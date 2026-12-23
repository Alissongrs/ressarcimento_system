// @title SURE API
// @version 1.0
// @description API do sistema de ressarcimento (SURE)
// @BasePath /
// @securityDefinitions.apikey BearerAuth
// @in header
// @name Authorization
package main

import (
	"context"
	"log"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"ressarcimento-backend/auth"
	"ressarcimento-backend/database"
	_ "ressarcimento-backend/docs"
	"ressarcimento-backend/handlers"
	"ressarcimento-backend/protocolos"
	"ressarcimento-backend/repositories"
	"ressarcimento-backend/rotinas"
	"ressarcimento-backend/routes"
	"ressarcimento-backend/saude"
	"ressarcimento-backend/services"
	"ressarcimento-backend/utils"
	"ressarcimento-backend/whatsapp"

	"github.com/go-co-op/gocron"
	"github.com/joho/godotenv"
)

func main() {
	if !loadEnv() {
		log.Println("Aviso: Não foi possível carregar .env (usando variáveis do sistema).")
	}

	// Configura slog como logger padrão (JSON em prod via LOG_FORMAT=json)
	utils.InitLogger()

	// Fixar timezone padrão da aplicação em America/Sao_Paulo
	if loc, err := time.LoadLocation("America/Sao_Paulo"); err == nil {
		time.Local = loc
	} else {
		slog.Warn("falha ao carregar timezone", "tz", "America/Sao_Paulo", "err", err)
	}

	// Valida configuração de segurança JWT (crítico em produção)
	if err := auth.ValidateJWTSetup(); err != nil {
		slog.Error("validação JWT falhou", "err", err)
		os.Exit(1)
	}

	// Abre as conexões (populará database.DB_App e database.DB_Consulta)
	database.InitDBs()
	database.InitGorm()

	db := database.DB_App
	if db == nil {
		slog.Error("database.DB_App está nil")
		os.Exit(1)
	}
	if database.GormDB_App == nil {
		slog.Error("database.GormDB_App está nil")
		os.Exit(1)
	}

	// Aquecedor do cache do motor F01-F05: mantém a Auditoria de Faturas rápida
	// (evita o recálculo frio de ~20s sobre 177k faturas no 1º load / pós-expiração).
	if sqlApp, dberr := database.GormDB_App.DB(); dberr == nil {
		handlers.StartMotorCacheWarmer(sqlApp)
	}
	// 09/12/2026: Energia, Acer e Usinas calculados ao subir (ninguém espera o 1º cálculo pós-deploy)
	go saude.Protegido("aquecer_paineis", handlers.AquecerPaineis)()

	startScheduler()

	r := routes.SetupRouter(database.GormDB_App)

	slog.Info("servidor iniciado", "addr", ":8080")
	if err := r.Run(":8080"); err != nil {
		slog.Error("erro fatal ao iniciar servidor", "err", err)
		os.Exit(1)
	}
}

// loadEnv tenta carregar .env em caminhos comuns (cwd, backend/, e diretório do executável).
func loadEnv() bool {
	candidates := []string{
		".env",
		filepath.Join("backend", ".env"),
	}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		candidates = append(candidates, filepath.Join(exeDir, ".env"))
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(cwd, ".env"))
	}
	seen := make(map[string]struct{})
	for _, p := range candidates {
		if p == "" {
			continue
		}
		if _, ok := seen[p]; ok {
			continue
		}
		seen[p] = struct{}{}
		log.Printf("Tentando carregar .env de: %s", p)
		if err := godotenv.Load(p); err == nil {
			log.Printf("Carregado .env de: %s", p)
			return true
		} else {
			log.Printf("Falha ao carregar .env de %s: %v", p, err)
		}
	}
	return false
}

// startScheduler configura e inicia todas as tarefas agendadas.
func startScheduler() {
	// Agendador usando fuso de Brasilia
	loc := time.Local
	s := gocron.NewScheduler(loc)
	// 09/12/2026: toda tarefa roda uma vez por vez (pula se a anterior ainda roda) e pânico não derruba
	// o backend — vira execução com erro no painel de saúde (saude/protegido.go).
	gocron.SetPanicHandler(func(nome string, r interface{}) { saude.RegistrarPanico(nome, r) })
	agendar := func(nome string, quando *gocron.Scheduler, fn func()) {
		if _, err := quando.Do(saude.Protegido(nome, fn)); err != nil {
			log.Printf("[agenda] falha ao agendar %s: %v", nome, err)
		}
	}

	log.Println("Configurando agendador de tarefas...")

	// Inicializa tabela/índices de resumos apenas uma vez
	{
		repo := repositories.NewResumoRepo(database.GormDB_App)
		if err := repo.EnsureTable(context.Background()); err != nil {
			log.Printf("[resumo] Aviso: falha ao garantir tabela/indices: %v", err)
		}
	}

	// Tarefa 0: Ler e-mails recebidos a cada 5 minutos (desabilitado por padrão)
	// Habilite definindo IMAP_ENABLE=1 no ambiente
	if os.Getenv("IMAP_ENABLE") == "1" {
		agendar("emails", s.Every(1).Minutes(), saude.ComPing("emails", services.LerEmailsRecebidos))
	} else {
		log.Println("IMAP desabilitado (defina IMAP_ENABLE=1 para habilitar)")
	}

	// Tarefa 1: Verificar pendências de fluxo a cada 10 dias às 10:00
	agendar("pendencias_fluxo", s.Every(10).Days().At("10:00"), services.VerificarPendenciasDeFluxo)

	// Tarefa 2: Enviar e-mail com movimentações de processos duas vezes ao dia (DESABILITADO)
	// s.Every(1).Day().At("06:00").Do(services.EnviarEmailMovimentacoesDiarias)
	// s.Every(1).Day().At("12:00").Do(services.EnviarEmailMovimentacoesDiarias)

	// Tarefa 3: Enviar informativo geral toda sexta-feira às 18:00
	agendar("informativo_semanal", s.Cron("0 18 * * 5"), services.EnviarInformativoSemanal)

	// Tarefa 4: Checar prazos de requisições (a cada 1 hora)
	agendar("prazos_requisicoes", s.Every(1).Hour(), services.ChecarPrazosRequisicoes)
	// Tarefa 5: Checar prazos de processos (a cada 1 hora)
	agendar("prazos", s.Every(1).Hour(), saude.ComPing("prazos", services.ChecarPrazosProcessos))
	// Tarefa 5b: status × histórico — todo dia 06:30 conta os processos cujo espelho não bate
	// com a última movimentação e avisa os administradores (Tarefas do sistema corrige um a um)
	agendar("divergencias_status", s.Every(1).Day().At("06:30"), saude.Executar("divergencias_status", services.ChecarDivergenciasStatus))
	// Tarefa 5b1: lista de Auditados (FATURA_APONTAMENTOS_AUDITADOS) refeita todo dia 05:00, depois da extração da noite
	if _, err := s.Every(1).Day().At("05:00").Do(saude.Protegido("auditados", saude.ExecutarComResumo("auditados", handlers.AtualizarAuditadosDiario))); err != nil {
		log.Printf("[agendador] auditados: %v", err)
	}
	// Tarefa 5b2: pedidos do chat parados há mais de 24h, com erro ou reprovados — todo dia 07:00 avisa os
	// administradores na tela (Tarefas do sistema → Pedidos do chat lista um a um)
	if _, err := s.Every(1).Day().At("07:00").Do(saude.Protegido("pedidos_parados", saude.Executar("pedidos_parados", services.ChecarSolicitacoesParadas))); err != nil {
		log.Printf("[agendador] pedidos_parados: %v", err)
	}
	// Tarefa 5b3: leituras do banco interrompidas (rows.Err) — de hora em hora vira execução no painel de saúde
	if _, err := s.Every(1).Hour().Do(saude.Protegido("leituras_banco", saude.ChecarLeituras)); err != nil {
		log.Printf("[agendador] leituras_banco: %v", err)
	}

	// Tarefa 5a: Atualizar cache de sugestão de cobrança/SR dos processos vencidos (a cada 1 hora)
	agendar("cobrancas_cache", s.Every(1).Hour(), handlers.ProcessarCobrancasCache)

	// Tarefa 5b: Enviar e-mail da equipe de ressarcimento quando alerta "para_todos" vence
	agendar("alertas_todos", s.Every(1).Day().At("08:00"), services.ChecarAlertasParaTodos)

	// Tarefa 5c: Enviar e-mail para alertas pessoais (para_todos=0) que vencem hoje e ainda não foram enviados
	agendar("alertas_pessoais", s.Every(1).Day().At("08:05"), services.ChecarAlertasPessoaisHoje)

	// Tarefa 6: Processar resumos pendentes (a cada 1 minuto)
	agendar("resumos", s.Every(1).Minutes(), func() {
		ctx := context.Background()
		resRepo := repositories.NewResumoRepo(database.GormDB_App)
		procRepo := repositories.NewProcessosRepo(database.GormDB_App)
		srv := services.NewResumoService(resRepo, procRepo)
		_ = srv.ProcessarResumos(ctx, 20)
	})

	// Tarefa 7: Atualizar CSVs para modelos ML (a cada 1 hora)
	// Gera dados atualizados para AdminPlanilha requisições e Ativos
	agendar("csvs_ml", s.Every(1).Hour(), services.AtualizarCSVsMLAsync)

	// Tarefa 8: Treinar Score de Progressão Model (a cada 1 hora)
	// Atualiza automaticamente com dados mais recentes do banco
	agendar("score_model", s.Every(1).Hour(), services.AtualizarScoreModelAsync)

	// Tarefa 9: rotinas aprovadas (#rotina no chat) + e-mail dos lembretes com hora marcada (a cada 1 minuto)
	agendar("rotinas_chat", s.Every(1).Minutes(), saude.ComPing("rotinas_chat", rotinas.RodarDevidas))

	// Tarefa 10: protocolos ANEEL — lê e-mails da ANEEL, atualiza situação e cria tarefas (a cada 15 minutos)
	agendar("protocolos_aneel", s.Every(15).Minutes(), saude.ComPing("protocolos_aneel", protocolos.RodarAgendado))
	// Tarefa 11: saúde das rotinas (melhoria 5) — sinal de vida do agendador a cada minuto e, a cada 15 min,
	// confere o catálogo (cron da VPS + backend) e avisa o responsável configurado em Tarefas do sistema → Rotinas
	agendar("backend_agendador", s.Every(1).Minutes(), func() { saude.Ping("backend_agendador") })
	agendar("monitorar", s.Every(15).Minutes(), saude.Monitorar)
	// WhatsApp da empresa: reabre a sessão vinculada por QR code (avisos das tarefas + monitor)
	go whatsapp.Iniciar()

	log.Println("Agendador de tarefas iniciado.")
	s.StartAsync()
}
