// routes/routes.go
package routes

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	swaggerFiles "github.com/swaggo/files"
	ginSwagger "github.com/swaggo/gin-swagger"

	"ressarcimento-backend/database"
	"ressarcimento-backend/handlers"
	handlersV2 "ressarcimento-backend/handlers/v2"
	"ressarcimento-backend/middleware"
	"ressarcimento-backend/repositories"
	"ressarcimento-backend/services"

	"gorm.io/gorm"
)

func maskTokenQuery(raw string) string {
	if raw == "" {
		return raw
	}
	vals, err := url.ParseQuery(raw)
	if err == nil {
		if _, ok := vals["token"]; ok {
			vals.Set("token", "***")
		}
		return vals.Encode()
	}
	if idx := strings.Index(raw, "token="); idx >= 0 {
		rest := raw[idx+len("token="):]
		if end := strings.Index(rest, "&"); end >= 0 {
			return raw[:idx] + "token=***" + rest[end:]
		}
		return raw[:idx] + "token=***"
	}
	return raw
}

func registerGestorHistoricoRoutes(group *gin.RouterGroup) {
	group.POST("/processos/:id/historico/:hid/anexos", handlers.AddHistoricoAnexo)
	group.POST("/processos/:id/historico/:hid/extrair-email", handlers.ExtrairDadosEmail)
}

func SetupRouter(gdb *gorm.DB) *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(middleware.RequestID()) // P2-7: X-Request-ID por requisição (rastreio ponta a ponta)
	r.Use(middleware.Metrics())   // P2-7: contabiliza requisições p/ o /metrics
	// P2-7: /metrics em formato Prometheus (texto), restrito a IP interno/admin (mesmo guard do Swagger).
	r.GET("/metrics", middleware.SwaggerGuard(), middleware.MetricsHandler)
	r.Use(gin.LoggerWithFormatter(func(param gin.LogFormatterParams) string {
		// Gin v1.11 já inclui a query string em param.Path — extrai o basePath
		// antes de remontar com a query mascarada (evita duplicação tipo "?limit=0?limit=0").
		basePath := param.Path
		if idx := strings.Index(basePath, "?"); idx >= 0 {
			basePath = basePath[:idx]
		}
		path := basePath
		if param.Request != nil && param.Request.URL != nil && param.Request.URL.RawQuery != "" {
			raw := maskTokenQuery(param.Request.URL.RawQuery)
			if raw != "" {
				path = basePath + "?" + raw
			}
		}
		return fmt.Sprintf("[GIN] %v | %3d | %13v | %15s | %-7s %s\n",
			param.TimeStamp.Format("2006/01/02 - 15:04:05"),
			param.StatusCode,
			param.Latency,
			param.ClientIP,
			param.Method,
			path,
		)
	}))
	// P2-9: confia apenas nos proxies internos (Caddy/nginx em redes docker + loopback).
	// Assim c.ClientIP() retorna o IP REAL do cliente (não o do proxy), corrigindo o
	// rate-limit de login que antes era global (todos compartilhavam o IP do proxy → DoS)
	// e o IP de auditoria. Override via TRUSTED_PROXIES (CIDRs separados por vírgula).
	trustedProxies := []string{"127.0.0.1/32", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"}
	if env := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")); env != "" {
		trustedProxies = trustedProxies[:0]
		for _, p := range strings.Split(env, ",") {
			if p = strings.TrimSpace(p); p != "" {
				trustedProxies = append(trustedProxies, p)
			}
		}
	}
	if err := r.SetTrustedProxies(trustedProxies); err != nil {
		println("[routes] aviso: falha ao definir trusted proxies:", err.Error())
	}

	// Multipart: 32MB em RAM; excedente vai para disco (evita DoS por upload massivo)
	r.MaxMultipartMemory = 32 << 20 // 32MB

	// MigraÃ§Ãµes bÃ¡sicas
	if err := database.RunMigrations(); err != nil {
		println("[routes] migraÃ§Ãµes falharam:", err.Error())
	}
	sqlDB, _ := gdb.DB()
	if sqlDB != nil {
		database.LogSnapshotSyncStatus(sqlDB)
		database.BackfillSnapshotIfEnabled(sqlDB)
	}

	// VIEW usada no Kanban Fast
	if gdb != nil {
		if err := repositories.NewHistoricoRepo(gdb).EnsureViewUltimoHistorico(context.Background()); err != nil {
			println("[routes] aviso: falha ao garantir VIEW VW_ULTIMO_HISTORICO:", err.Error())
		}
	}

	// ===== CORS =====
	// Origens permitidas: configurar via CORS_ALLOW_ORIGINS (CSV) no .env
	// Em dev: CORS_ALLOW_ORIGINS=http://localhost:5173,http://localhost:3000
	// Em prod (same-origin nginx): CORS_ALLOW_ORIGINS pode ficar vazio
	var allowedOrigins []string
	if env := strings.TrimSpace(os.Getenv("CORS_ALLOW_ORIGINS")); env != "" {
		for _, p := range strings.Split(env, ",") {
			p = strings.TrimSpace(p)
			if p != "" {
				allowedOrigins = append(allowedOrigins, p)
			}
		}
	}
	if len(allowedOrigins) == 0 {
		// Fallback dev-only: aceita localhost; em prod definir CORS_ALLOW_ORIGINS
		allowedOrigins = []string{
			"http://localhost:3000",
			"http://localhost:5173",
			"http://127.0.0.1:5173",
			"http://127.0.0.1:3000",
		}
		println("[routes] ATENÇÃO: CORS_ALLOW_ORIGINS não definido — usando fallback localhost (inseguro em prod)")
	}

	cfg := cors.Config{
		AllowOrigins: allowedOrigins,
		AllowMethods: []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"},
		AllowHeaders: []string{
			"Origin", "Content-Type", "Authorization",
			"X-Auth-Token", "X-Session-Token", "Accept", "Cache-Control",
			"X-CSRF-Token",
		},
		AllowCredentials: true,
		ExposeHeaders: []string{
			"Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "WWW-Authenticate",
		},
	}
	r.Use(cors.New(cfg))

	// Swagger (OpenAPI) UI — restrito a IPs internos OU bearer admin
	swaggerEnabled := os.Getenv("SWAGGER_ENABLED") != "false"
	if swaggerEnabled {
		r.GET("/swagger/*any", middleware.SwaggerGuard(), ginSwagger.WrapHandler(swaggerFiles.Handler))
	}

	// Liberar OPTIONS (preflight) antes de autenticaÃ§Ã£o para evitar 403 em CORS
	r.Use(func(c *gin.Context) {
		if c.Request.Method == http.MethodOptions {
			c.Status(http.StatusOK)
			c.Abort()
			return
		}
	})

	// ===== RATE LIMITING GLOBAL =====
	// Aplica a todas as rotas exceto health checks
	r.Use(middleware.GlobalRateLimit())

	// ===== COMPRESSÃƒO GZIP =====
	// Comprime respostas JSON e HTML automaticamente
	r.Use(middleware.Gzip())

	// Arquivos estÃ¡ticos
	// 09/12/2026: /uploads exige login (cookie auth_token ou ?token=); antes qualquer um com o link baixava o arquivo
	r.Group("/uploads", middleware.AuthOrQueryToken()).Static("/", "./uploads")

	// ===== SSE pÃºblicas (aliases DEV) =====
	// Aceitam ?token= porque EventSource nÃ£o envia Authorization
	r.GET("/apialertasstream", middleware.AuthOrQueryToken(), handlers.StreamAlertas)
	r.GET("/apievents", middleware.AuthOrQueryToken(), handlers.StreamGlobalEvents)

	// ====== DI: processos fast (repo -> service -> handler) ======
	procRepo := repositories.NewProcessosRepo(gdb)
	procSvc := services.NewProcessosService(procRepo)
	procHandler := handlers.NewProcessosHandler(procSvc)

	// ====== DI: dashboard ======
	dashRepo := repositories.NewDashboardRepo(gdb)
	dashSvc := services.NewDashboardService(dashRepo)
	dashHandler := handlers.NewDashboardHandler(dashSvc)

	// ============================================================
	// API v1
	// ============================================================
	apiV1 := r.Group("/api/v1")
	{
		// Health checks (mÃºltiplas versÃµes para diferentes necessidades)
		apiV1.GET("/healthz", handlers.SimpleHealthCheck)   // Simples (ok: true)
		apiV1.GET("/health", handlers.AdvancedHealthCheck)  // AvanÃ§ado (verifica dependÃªncias)
		apiV1.GET("/health/live", handlers.LivenessCheck)   // Kubernetes liveness
		apiV1.GET("/health/ready", handlers.ReadinessCheck) // Kubernetes readiness

		// ===== SSE oficiais =====
		apiV1.GET("/alertas/stream", middleware.AuthOrQueryToken(), handlers.StreamAlertas)
		apiV1.GET("/events", middleware.AuthOrQueryToken(), handlers.StreamGlobalEvents)
		// anexo do WhatsApp: <img src> e links abrem sem header, então aceita cookie ou ?token=
		apiV1.GET("/whatsapp/anexo/:id", middleware.AuthOrQueryToken(), handlers.WhatsappAnexo)
		apiV1.GET("/processos/:id/events", middleware.AuthOrQueryToken(), handlers.StreamProcessoEvents)
		apiV1.GET("/anexos/:anexoId/download", middleware.AuthOrQueryToken(), handlers.DownloadAnexoByID)

		// ===== OCR CHAT (fora do grupo autenticado padrÃ£o)
		// Aceita Authorization: Bearer <jwt> OU ?token=<jwt> / cookies
		apiV1.POST("/ocr/chat",
			middleware.AuthOrQueryToken(),
			middleware.OCRChatRateLimit(),
			handlers.OCRChat,
		)

		// ===== DiagnÃ³stico simples (quem sou? / exp / role)
		apiV1.GET("/whoami", middleware.AuthOrQueryToken(), func(c *gin.Context) {
			uid, _ := c.Get("userID")
			userName, _ := c.Get("userName")
			role, _ := c.Get("role")
			userTipo, _ := c.Get("userTipoConta")
			c.JSON(200, gin.H{
				"userID":        uid,
				"userName":      userName,
				"role":          role,
				"userTipoConta": userTipo,
			})
		})

		// P2-6: auto-registro público DESABILITADO por padrão (sistema corporativo interno).
		// Para reabrir temporariamente, defina ALLOW_PUBLIC_REGISTER=true no ambiente.
		apiV1.POST("/register", middleware.AuthRateLimit(), handlers.Register)
		apiV1.POST("/login", middleware.AuthRateLimit(), handlers.Login)
		apiV1.POST("/logout", handlers.Logout)
		// /uc/:numero, /uc/:numero/faturas e /faturas-uc movidos para authRequired
		// (segurança: expunham razão social/CNPJ/endereço/link de fatura a chamadas anônimas)

		// Faturas Implantadas: movidas para authRequired em 09/12/2026 (eram públicas)

		apiV1.GET("/departamentos", handlers.GetDepartamentos)

		// ------------------- Autenticado (qualquer usuÃ¡rio) -------------------
		authRequired := apiV1.Group("/")
		authRequired.Use(middleware.AuthMiddleware())
		{
			// Faturas Implantadas (por id_uc) — exigem login desde 09/12/2026
			authRequired.GET("/faturas-implantadas", handlers.GetFaturasImplantadasByIdUC)
			authRequired.GET("/faturas-implantadas/count", handlers.CountFaturasImplantadasByIdUC)
			authRequired.GET("/faturas-implantadas/meses", handlers.GetFaturasImplantadasMeses)
			authRequired.GET("/faturas-implantadas/todas", handlers.GetFaturasImplantadasAllByIdUC)

			// /historico (geral) e /requisicoes/historico (alias) movidos para adminOnly abaixo —
			// só admin tem acesso à página Histórico global

			// Filtros
			authRequired.GET("/filtros/etapas", handlers.GetEtapasParaFiltro)
			authRequired.GET("/filtros/subetapas", handlers.GetSubEtapasParaFiltro)
			authRequired.GET("/filtros/etapas-subetapas", handlers.GetEtapaSubCombinacoes)
			authRequired.GET("/instancias-deferimento", handlers.ListInstanciasDeferimento)

			// Solicitacoes ao sistema (chat #sistema -> fila -> gestor aprova -> executor)
			authRequired.POST("/solicitacoes", handlers.CriarSolicitacao)
			authRequired.POST("/solicitacoes/interpretar", handlers.InterpretarSolicitacao)
			authRequired.POST("/chat/interpretar", handlers.InterpretarChat)            // camada OpenAI: intenção + pedido reescrito c/ contexto (não grava)
			authRequired.GET("/chat/interpretacoes", handlers.ListarInterpretacoesChat) // o que a camada OpenAI entendeu (só aprovador)
			authRequired.POST("/tempos-telas", handlers.RegistrarTemposTelas)           // tempo de carga das telas (navegador)
			authRequired.GET("/tempos-telas/resumo", handlers.ResumoTemposTelas)        // telas mais lentas (só aprovador)
			authRequired.GET("/solicitacoes/sou-aprovador", handlers.SouAprovador)
			authRequired.GET("/solicitacoes/paradas", handlers.ListarSolicitacoesParadas) // parados >24h, erro, reprovados (Tarefas do sistema)
			authRequired.GET("/solicitacoes", handlers.ListarSolicitacoes)
			authRequired.PUT("/solicitacoes/:id/aprovar", handlers.AprovarSolicitacao)
			authRequired.DELETE("/solicitacoes/:id", handlers.RejeitarSolicitacao)
			authRequired.PUT("/solicitacoes/:id/resultado", handlers.ResultadoSolicitacao)
			authRequired.GET("/solicitacoes/:id/protocolo", handlers.GetProtocolo)
			authRequired.POST("/solicitacoes/:id/reverter", handlers.ReverterSolicitacao)
			authRequired.PUT("/solicitacoes/:id/feedback", handlers.FeedbackSolicitacao)
			authRequired.POST("/solicitacoes/:id/corrigir", handlers.CorrigirSolicitacao)
			authRequired.POST("/solicitacoes/:id/responder-confirmacao", handlers.ResponderConfirmacao)
			authRequired.GET("/solicitacoes/:id/excel", handlers.ExportarSolicitacao)
			authRequired.GET("/solicitacoes/:id/export", handlers.ExportarSolicitacao)
			authRequired.POST("/solicitacoes/:id/anexo", handlers.UploadAnexoSolicitacao)
			authRequired.GET("/solicitacoes/:id/anexo/:aid", handlers.BaixarAnexoSolicitacao)

			// Rotinas (#rotina no chat → admin aprova → agendador) e lembretes entre usuários
			authRequired.POST("/rotinas/interpretar", handlers.InterpretarRotinaHandler)
			authRequired.POST("/rotinas", handlers.CriarRotinaHandler)
			authRequired.GET("/rotinas", handlers.ListarRotinasHandler)
			authRequired.GET("/rotinas/usuarios", handlers.UsuariosRotinasHandler)
			authRequired.GET("/rotinas/historico/:id", handlers.HistoricoRotinasUsuarioHandler)
			authRequired.POST("/rotinas/usuario/:id/desativar-todas", handlers.DesativarRotinasUsuarioHandler)
			authRequired.POST("/rotinas/execucoes/:id/desfazer", handlers.DesfazerExecucaoHandler)
			authRequired.POST("/rotinas/:id/acao", handlers.AcaoRotinaHandler)
			authRequired.GET("/rotinas/:id/execucoes", handlers.ExecucoesRotinaHandler)
			authRequired.POST("/lembretes/interpretar", handlers.InterpretarLembreteHandler)
			authRequired.POST("/lembretes", handlers.CriarLembreteHandler)

			// Protocolos ANEEL (acompanhamento a cada 1h) + tarefas geradas pelas mudanças
			authRequired.GET("/protocolos-aneel", handlers.ListarProtocolosAneel)
			authRequired.GET("/protocolos-aneel/resumo-processos", handlers.ResumoProtocolosPorProcesso)
			authRequired.GET("/protocolos-aneel/processo/:id", handlers.ProtocolosDoProcesso)
			authRequired.GET("/protocolos-aneel/consulta", handlers.ConsultarProtocoloAneel)
			authRequired.GET("/protocolos-aneel/analistas", handlers.AnalistasProtocolosAneel)
			authRequired.POST("/protocolos-aneel/vincular", handlers.VincularProtocoloAneel)
			authRequired.POST("/protocolos-aneel/sincronizar", handlers.SincronizarProtocolosAneel)
			authRequired.GET("/protocolos-aneel/site/abertos", handlers.AbertosSiteAneel)
			authRequired.POST("/protocolos-aneel/site/importar", handlers.ImportarSiteAneel)
			authRequired.POST("/protocolos-aneel/:id/responsavel", handlers.ResponsavelProtocoloAneel)
			authRequired.POST("/protocolos-aneel/:id/confirmar", handlers.ConfirmarVinculoProtocoloAneel)
			authRequired.GET("/tarefas", handlers.ListarTarefas)
			// WhatsApp da empresa (QR code) — só admin
			authRequired.GET("/whatsapp/estado", handlers.WhatsappEstado)
			authRequired.POST("/whatsapp/conectar", handlers.WhatsappConectar)
			authRequired.POST("/whatsapp/desconectar", handlers.WhatsappDesconectar)
			authRequired.GET("/whatsapp/conversas", handlers.WhatsappConversas)
			authRequired.GET("/whatsapp/mensagens", handlers.WhatsappMensagens)
			authRequired.GET("/whatsapp/insights", handlers.WhatsappInsights)
			authRequired.POST("/whatsapp/enviar", handlers.WhatsappEnviar)
			authRequired.GET("/whatsapp/grupos", handlers.WhatsappGrupos)
			authRequired.POST("/whatsapp/grupo-avisos", handlers.WhatsappDefinirGrupo)
			authRequired.GET("/whatsapp/historico", handlers.WhatsappHistorico)
			authRequired.POST("/whatsapp/historico/puxar", handlers.WhatsappHistoricoPuxar)
			authRequired.POST("/whatsapp/historico/parar", handlers.WhatsappHistoricoParar)
			authRequired.POST("/whatsapp/anexos/retentar", handlers.WhatsappAnexosRetentar)
			authRequired.POST("/whatsapp/enviar-arquivo", handlers.WhatsappEnviarArquivo)
			authRequired.POST("/whatsapp/contatos/atualizar", handlers.WhatsappContatosAtualizar)
			authRequired.GET("/tarefas/regras", handlers.ListarRegrasTarefa)
			authRequired.POST("/tarefas/regras", handlers.SalvarRegraTarefa)
			authRequired.POST("/tarefas/:id/direcionar", handlers.DirecionarTarefa)
			authRequired.POST("/tarefas/:id/concluir", handlers.ConcluirTarefa)

			// Histórico do chat de perguntas (Q&A) por usuário — durável no servidor
			// Voz do chat: texto → voz neural (edge-tts, voz feminina) — o front cai p/ a voz do navegador se falhar
			authRequired.POST("/voz/falar", handlers.FalarVoz)
			// SURE: saudação do dia (data/hora/temperatura + resumo de Prazos p/ quem cuida de SR)
			authRequired.GET("/chat/saudacao", handlers.ChatSaudacao)
			// Conversas com a SURE (histórico de conversas — retomar/excluir)
			authRequired.POST("/chat/conversas/msg", handlers.SalvarMsgConversa)
			authRequired.GET("/chat/conversas", handlers.ListarConversas)
			authRequired.GET("/chat/conversas/:sessao", handlers.MensagensConversa)
			authRequired.PUT("/chat/conversas/:sessao/titulo", handlers.SetTituloConversa)
			authRequired.DELETE("/chat/conversas/:sessao", handlers.ExcluirConversa)

			authRequired.GET("/chat/historico", handlers.GetChatHistorico)
			authRequired.PUT("/chat/historico", handlers.SaveChatHistorico)
			authRequired.DELETE("/chat/historico", handlers.ClearChatHistorico)

			// Regras (somente leitura)
			authRequired.GET("/rules", handlers.GetRules)
			authRequired.GET("/rules/active", handlers.GetActiveRules)

			// Informativo do sistema (janelinha): GET p/ todos, PUT (publicar) só admin
			authRequired.GET("/informativo", handlers.GetInformativo)

			// Batch meta para cards do Kanban
			authRequired.GET("/processos/cards-meta", handlers.GetProcessosCardsMeta)

			// UC: opÃ§Ãµes (unidade/empresa/concessionÃ¡ria)
			authRequired.GET("/uc/:numero/opcoes", handlers.GetUCOpcoesByNumero)
			// Movidos de público -> autenticado (expunham CNPJ/endereço/link de fatura)
			authRequired.GET("/uc/:numero", handlers.GetUCByNumero)
			authRequired.GET("/uc/:numero/faturas", handlers.GetFaturasByUC)
			authRequired.GET("/faturas-uc", handlers.GetFaturas)

			// Resumos de processo (persistidos)
			authRequired.GET("/processos/:id/summary", handlers.GetProcessoSummary)
			authRequired.POST("/processos/:id/summary/refresh", handlers.RefreshProcessoSummary)
			// ML (predicoes)
			authRequired.GET("/processo/:id/predict-status", handlers.PredictStatusML)
			authRequired.POST("/detect/anomaly", handlers.PredictAnomalyML)
			authRequired.POST("/predict/sla", handlers.PredictSLAML)
			// Monitoramento simples (status)
			authRequired.GET("/resumos/status", handlers.GetResumosStatus)
			// Lista de pendentes (preview)
			authRequired.GET("/resumos/pending", handlers.GetResumosPending)
			// Enfileirar em massa (ids, mode=changed|all, limit)
			authRequired.POST("/resumos/enqueue", handlers.EnqueueResumos)

			// RequisiÃ§Ãµes
			authRequired.POST("/requisicoes", handlers.CreateRequisicaoPersist)
			authRequired.GET("/requisicoes/departamento", handlers.GetRequisicoesDepartamento)

			// Alertas
			// sininho: avisos pessoais + histórico de protocolos ANEEL
			authRequired.GET("/avisos", handlers.GetAvisos)
			authRequired.POST("/avisos/:id/ciente", handlers.AvisoCiente)
			authRequired.POST("/avisos/tarefas/:id/ciente", handlers.TarefaCiente)
			authRequired.POST("/avisos/tarefas/:id/assumir", handlers.TarefaAssumir)
			authRequired.GET("/alertas", handlers.GetAlertas)
			authRequired.POST("/alertas", handlers.CreateAlerta)
			authRequired.POST("/alertas/marcar-lido", handlers.MarcarAlertaComoLido)
			authRequired.POST("/alertas/ack", handlers.AckAlertas)
			authRequired.PUT("/alertas/:id", handlers.UpdateAlerta)
			authRequired.DELETE("/alertas/:id", handlers.DeleteAlerta)

			// Faturas auxiliares
			authRequired.GET("/faturas-anos", handlers.GetFaturasAnos)

			// Faturas Kanban (AnÃ¡lise de Desvio)
			authRequired.GET("/faturas/cache", handlers.ListFaturasCache)

			// FATURA_DADOS_EXTRAIDOS — pipeline OCR + IA
			authRequired.GET("/faturas-extraidas", handlers.ListFaturasDadosExtraidos)
			authRequired.GET("/faturas-extraidas/:uid", handlers.GetFaturaDadosExtraida)
			authRequired.GET("/faturas/fde-ficha-resumo", handlers.GetFDEFichaResumo)
			authRequired.GET("/faturas/fde-uc-historico", handlers.GetFDEUCHistorico)
			// Encaminhar: baixar todas as faturas da unidade em .zip / criar job OCR da unidade
			authRequired.GET("/faturas/download-zip", handlers.DownloadFaturasZip)
			authRequired.POST("/faturas/ocr-lote-from-unidade", handlers.OcrLoteFromUnidade)

			// Correção manual de campos por analista (auditada em FT_AUDIT_EDICAO)
			authRequired.PATCH("/faturas/:id", handlers.PatchFatura)

			// Fichas de AnÃ¡lise (F01â€“F05 + Resumo)
			authRequired.GET("/faturas/ficha/resumo", handlers.ListFichaResumo)
			authRequired.GET("/faturas/ficha/01", handlers.ListFicha01)
			authRequired.GET("/faturas/ficha/02", handlers.ListFicha02)
			authRequired.GET("/faturas/ficha/03", handlers.ListFicha03)
			authRequired.GET("/faturas/ficha/04", handlers.ListFicha04)
			authRequired.GET("/faturas/ficha/05", handlers.ListFicha05)
			authRequired.GET("/faturas/anotacoes-campo", handlers.GetAnotacoesCampo)
			authRequired.GET("/faturas/ficha/06", handlers.ListFicha06)
			authRequired.GET("/faturas/ficha/07", handlers.ListFicha07)
			authRequired.GET("/faturas/ficha/08", handlers.ListFicha08)
			authRequired.GET("/faturas/ficha/09", handlers.ListFicha09)
			authRequired.GET("/faturas/ficha/10", handlers.ListFicha10)
			authRequired.GET("/faturas/ficha/11", handlers.ListFicha11)
			authRequired.GET("/faturas/ficha/12", handlers.ListFicha12)
			authRequired.GET("/faturas/ficha/13", handlers.ListFicha13)
			authRequired.GET("/faturas/ficha/14", handlers.ListFicha14)
			authRequired.GET("/faturas/uc-historico", handlers.GetUCFaturas)
			authRequired.GET("/faturas/uc-consumo-chart", handlers.GetUCConsumoChart)
			authRequired.GET("/faturas/ucs-resumo", handlers.GetUCsResumo)
			authRequired.GET("/faturas/analisadas", handlers.GetFaturasAnalisadas)
			authRequired.POST("/faturas/decisao", handlers.PATCHFaturaDecisao)
			authRequired.POST("/faturas/ficha/aprovar", handlers.AprovarFicha)
			authRequired.POST("/faturas/ficha/deletar", handlers.DeletarFicha)
			authRequired.GET("/faturas/clientes-ia", handlers.GetResumoClientes)
			authRequired.GET("/faturas/clientes-ia/detalhe", handlers.GetClienteIAFaturas)
			authRequired.GET("/faturas/ucs-em-processo", handlers.ListUCsEmProcesso)
			authRequired.GET("/faturas/ficha/processo-vinculado", handlers.GetProcessoVinculado)
			authRequired.POST("/faturas/aisure/chat", handlers.AisureChatHandler)
			authRequired.GET("/faturas/aisure/fetch", handlers.AisureFetchFaturaHandler)
			authRequired.POST("/faturas/aisure/anexar-ao-processo", handlers.AisureAttachFaturaToProcessHandler)
			authRequired.POST("/faturas/aisure/confirmar", handlers.AisureConfirmarHandler)
			authRequired.POST("/faturas/analise-resultado/salvar", handlers.SalvarResultadoIAFicha)
			authRequired.POST("/faturas/reset-ia", handlers.ResetFaturaIA)
			authRequired.POST("/faturas/aisure/gerar-email", handlers.GerarEmailHandler)
			authRequired.POST("/faturas/aisure/descricao-apontamento", handlers.GerarDescricaoApontamentoHandler)
			// OCR em lote (Auditoria Inteligente — Fase 2). Sandbox, não grava no banco.
			authRequired.POST("/ocr-lote/upload", handlers.OcrLoteUpload)
			authRequired.GET("/ocr-lote/cruzar-fde", handlers.OcrLoteCruzarFDE)
			authRequired.POST("/ocr-lote/run/:job", handlers.OcrLoteRun)
			authRequired.GET("/ocr-lote/status/:job", handlers.OcrLoteStatus)
			authRequired.GET("/ocr-lote/relatorio/:job", handlers.OcrLoteRelatorio)
			authRequired.POST("/ia/testar-prompt", handlers.TestarPromptHandler)
			authRequired.POST("/ia/analisar-fatura/:id", handlers.AnalisarFaturaRegrasHandler)
			authRequired.POST("/ia/arbitrar-fatura/:id", handlers.ArbitrarFaturaHandler)

			// Análise de Desvio - Resultado IA (novo)
			authRequired.GET("/faturas/com-analise", handlers.ListFaturasComAnalise)
			authRequired.GET("/faturas/fde-analise", handlers.ListFaturasFDEAnalise)
			authRequired.GET("/faturas/fde-analise/resumo", handlers.GetResumoFDEAnalise)
			// 🅰️ Aba ACER (empresa 2028) — fonte FATURA_ACER_DADOS_EXTRAIDOS, mesmo motor.
			authRequired.GET("/acer/resumo", handlers.GetAcerResumo)
			authRequired.GET("/acer/apontamentos", handlers.GetAcerApontamentos)
			authRequired.GET("/acer/uc-historico", handlers.GetAcerUCHistorico)

			// Consulta Claro (somente leitura) — FATURA_CLARO_DADOS_EXTRAIDOS
			authRequired.GET("/claro/resumo", handlers.GetClaroResumo)
			authRequired.GET("/claro/faturas", handlers.GetClaroFaturas)
			authRequired.GET("/claro/uc-cobertura", handlers.GetClaroCoberturaUC)
			// 💧 Auditoria de Faturas de ÁGUA (fase 1 — sobre FATURA_AGUA_DADOS + snapshot)
			// ⚡ Auditoria das faturas das USINAS (Thopen) — motor F01–F05 ao vivo sobre FATURA_USINA* (somente leitura)
			authRequired.GET("/usinas/apontamentos", handlers.GetUsinasApontamentos)
			authRequired.GET("/usinas/lista", handlers.GetUsinasLista)    // tela usina-first: 1 linha por usina + contagens
			authRequired.GET("/usinas/detalhe", handlers.GetUsinaDetalhe) // dossiê de 1 usina: faturas + linha do tempo de eventos
			authRequired.GET("/usinas/fatura", handlers.GetUsinaFatura)   // fatura de usina montada (Fase 3): cabeçalho + itens + medições + GD + apontamento
			authRequired.GET("/usinas/uc-historico", handlers.GetUsinasUCHistorico)
			authRequired.GET("/regras-conjunto/:conjunto", handlers.GetRegrasConjunto)
			authRequired.PUT("/regras-conjunto/:conjunto", handlers.SalvarRegrasConjunto)
			authRequired.GET("/parametros/aneel/status", handlers.StatusANEEL)
			// 🅰️ Acer — regras da ANEEL e CIP (F28 F41 F42 F58 F51) escolhidas no botão ⚙ Regras da aba
			authRequired.GET("/acer/regras-achados", handlers.GetAcerRegrasAchados)
			authRequired.GET("/acer/painel", handlers.GetAcerPainel)
			authRequired.PUT("/acer/veredito", handlers.PutAcerVeredito)              // loop de precisão: grava veredito do apontamento
			authRequired.GET("/acer/veredito-painel", handlers.GetAcerVeriditoPainel) // loop de precisão: precisão por regra
			authRequired.GET("/energia/apontamentos", handlers.GetEnergiaApontamentos)
			authRequired.GET("/faturas/agua-analise", handlers.ListAguaAnalise)
			authRequired.GET("/faturas/agua-analise/resumo", handlers.GetAguaResumo)
			authRequired.GET("/faturas/agua/:id/historico", handlers.GetAguaHistorico)
			authRequired.GET("/faturas/agua/:id/pdf", handlers.GetAguaFaturaPDF)
			authRequired.GET("/faturas/agua/:id/dossie", handlers.GetAguaDossie)
			// dossiê do apontamento de energia (abas Energia, Acer, Usinas): conta, regra, histórico e a fatura marcada
			authRequired.GET("/dossie/:base/:id", handlers.GetDossieEnergia)
			authRequired.POST("/faturas/agua/:id/rejeitar", handlers.RejeitarAguaApontamento)
			authRequired.GET("/faturas/fde-analise/empresas", handlers.ListEmpresasFDEAnalise)
			authRequired.GET("/faturas/fde-analise/rankings", handlers.GetRankingsFDEAnalise)
			// Busca no sgeeasy (Faturas_Registradas_Cache) — link por UC+período e dados por UC.
			authRequired.GET("/faturas/link-sgeeasy", handlers.BuscarLinkFaturaSgeeasy)
			authRequired.GET("/faturas/buscar-uc", handlers.BuscarDadosUCSgeeasy)
			authRequired.GET("/requisicoes/uc-lookup", handlers.RequisicaoUCLookup)
			authRequired.GET("/carteira/ucs", handlers.GetCarteiraUCs) // Auditoria de Faturas: UC+mês já em processo/requisição
			authRequired.GET("/faturas/fde-analise/sgeeasy-gap", handlers.GetDesvioSgeeasyGap)
			authRequired.GET("/faturas/fde-analise/convergencia", handlers.GetConvergenciaFDEAnalise)
			authRequired.GET("/faturas/uc-historico-local", handlers.GetUCHistoricoLocal)
			// ⭐ Motor de Análise de Desvio (F01-F05 ao vivo sobre a FDE) — JSON motor-only
			authRequired.GET("/desvio/casos", handlers.GetDesvioCasos)
			// ⭐ Análise de Desvio sobre a FRC (sgeeasy) — fonte temporária enquanto a FDE
			//    está sendo configurada. F01-F05 (sem F03), restrito a {144,189,4}.
			authRequired.GET("/desvio/frc", handlers.GetDesvioFRC)
			// ⭐ Apontamentos do motor VERIFICADO sobre a Faturas_Registradas_Cache (sgeeasy)
			authRequired.GET("/desvio/origem", handlers.ListApontamentosOrigem)
			authRequired.GET("/desvio/origem/empresas", handlers.ListEmpresasApontamentosOrigem)
			authRequired.GET("/desvio/origem/resumo", handlers.ResumoApontamentosOrigem)
			authRequired.GET("/faturas/:id/detalhes", handlers.GetFaturaDetalhes)
			authRequired.POST("/faturas/:id/reprocessar-ia", handlers.ReprocessarFaturaIA)
			authRequired.POST("/faturas/:id/reanalise-fde", handlers.ReanaliseFDEHandler)

			// IA no modal de Auditoria de Faturas: auditar valores (gpt-5.4-mini) + chat (gpt-5.4-nano)
			authRequired.POST("/faturas/:id/auditar", handlers.AuditarValoresFatura)
			// Auditoria comparativa (FDE + sgeeasy + IA em JSON estruturado — modal 3 colunas)
			authRequired.POST("/faturas/:id/auditar-comparativo", handlers.AuditarComparativoFatura)
			// Validação manual dos campos comparativos (grava direto na FDE + audit trail)
			authRequired.POST("/faturas/:id/validar-comparativo", handlers.ValidarComparativoFatura)
			// Análise completa com prompt v19 (auditor F01-F05 canônico)
			authRequired.POST("/faturas/:id/analisar-v19", handlers.AnalisarFaturaComPromptV19)
			authRequired.POST("/faturas/:id/analisar-historico", handlers.AnalisarHistoricoUC)
			authRequired.GET("/faturas/:id/chat", handlers.GetChatFatura)
			authRequired.POST("/faturas/:id/chat", handlers.ChatFatura)
			// Rejeitar apontamento (falso positivo) → sai da lista da Auditoria
			authRequired.POST("/faturas/:id/rejeitar-apontamento", handlers.RejeitarApontamento)
			// Nota de verificação do analista no apontamento (observacao — sobrevive ao rebuild)
			authRequired.POST("/faturas/:id/observacao-auditado", handlers.SetObservacaoAuditado)
			// Todos os apontamentos (meses flagados) de uma UC — p/ os chips do modal
			authRequired.GET("/faturas/uc-apontamentos", handlers.ListApontamentosUC)
			// Rejeitar apontamento SGEEASY (Inconclusivos/Outlier, sem linha na FDE) por uid.
			// Prefixo próprio p/ não conflitar com o wildcard /faturas/:id no gin.
			authRequired.POST("/sgeeasy/rejeitar-apontamento", handlers.RejeitarApontamentoSgeeasy)
			// ⭐ v19 — popula colunas v19 via pdf_pipeline_v2 (subprocess Python)
			authRequired.POST("/faturas/:id/processar-v2", handlers.ProcessarV2Handler)
			// ⭐ v19 — audit trail: histórico de reanálises da fatura
			authRequired.GET("/faturas/:id/reanalises", handlers.ListarReanalisesHandler)
			authRequired.POST("/faturas/:id/analisar-medidor", handlers.AnalisarMedidorHandler)
			authRequired.GET("/faturas/uc/:uc/comparar-medidores", handlers.CompararMedidoresUCHandler)
			authRequired.GET("/faturas/uc/:uc/comparar-leituras", handlers.CompararLeiturasUCHandler)
			authRequired.POST("/faturas/:id/f04/aprovar", handlers.AprovarF04Handler)
			authRequired.POST("/faturas/:id/f04/desaprovar", handlers.DesaprovarF04Handler)
			authRequired.POST("/faturas/:id/rejeitar-fde", handlers.RejeitarFaturaFDEHandler)

			// Busca global
			authRequired.GET("/search/global", handlers.SearchGlobal)

			// Feedback
			authRequired.POST("/feedback", handlers.CreateFeedback)
			authRequired.POST("/ai/resumo/feedback", handlers.CreateResumoFeedback)
			authRequired.POST("/chat/rag", handlers.ChatRAGHandler)
			authRequired.POST("/chat/upload", handlers.ChatUploadHandler)
			authRequired.POST("/chat/extract-pdf", handlers.ChatExtractPDFHandler)
			authRequired.POST("/chat/learn", handlers.ChatLearnHandler)
			authRequired.POST("/chat/sessions", handlers.CreateChatSession)
			authRequired.GET("/chat/sessions", handlers.ListChatSessions)
			authRequired.GET("/chat/sessions/:id/messages", handlers.ListChatMessages)
			authRequired.POST("/chat/sessions/:id/messages", handlers.AddChatMessage)
			authRequired.DELETE("/chat/sessions/:id", handlers.DeleteChatSession)
			authRequired.POST("/chat/processos", handlers.ChatProcessosHandler)
			authRequired.GET("/chat/processos/contexto", handlers.ChatProcessosContextoHandler)

			// Irregularidades
			authRequired.GET("/tipos-irregularidade", handlers.GetTiposIrregularidade)
			authRequired.GET("/tipos-irregularidade/:tipoID/subtipos", handlers.GetSubtiposIrregularidade)

			// Dashboard de deferidos (autenticado)
			authRequired.GET("/dashboard/deferidos", handlers.GetDashboardDeferidos)

			// HistÃ³rico (qualquer usuÃ¡rio autenticado)
			authRequired.GET("/requisicoes/:id/historico", handlers.GetHistoricoByRequisicaoID)
			authRequired.GET("/requisicoes/:id", handlers.GetRequisicaoByID)
			authRequired.GET("/processos/:id/historico", handlers.GetHistoricoMovimentacoes)
		}

		// ------------------------- Gestor -------------------------
		gestorRequired := apiV1.Group("/")
		gestorRequired.Use(middleware.AuthMiddleware(), middleware.GestorMiddleware())
		{
			// RequisiÃ§Ãµes (triagem)
			gestorRequired.GET("/requisicoes", handlers.GetAllRequisicoes)
			gestorRequired.GET("/requisicoes/:id/faturas", handlers.GetFaturasSelecionadasByRequisicaoID)
			gestorRequired.POST("/requisicoes/:id/update", handlers.UpdateRequisicaoCompleta)
			gestorRequired.GET("/requisicoes/:id/anexos", handlers.GetAnexosByRequisicaoID)
			gestorRequired.POST("/requisicoes/:id/anexos", handlers.AddAnexoByRequisicaoID)
			gestorRequired.DELETE("/requisicoes/:id/anexos/:anexoId", handlers.DeleteAnexoByRequisicaoID)

			// Processos (fluxo)
			gestorRequired.GET("/processos/kanban", handlers.GetProcessosKanban) // legado
			gestorRequired.GET("/processos/kanban-fast", procHandler.KanbanFast) // fast
			registerGestorHistoricoRoutes(gestorRequired)
			gestorRequired.GET("/processos/:id/deferimento", handlers.GetDeferimentoByProcesso)
			gestorRequired.POST("/processos/:id/movimentar", handlers.MovimentarProcesso)
			gestorRequired.POST("/processos/:id/deferimento", handlers.SalvarDeferimentoSimples)
			gestorRequired.POST("/processos/:id/comentar", handlers.ComentarProcesso)
			gestorRequired.POST("/processos/:id/descartar", handlers.DescartarProcesso)
			gestorRequired.POST("/processos/:id/alerta", handlers.SalvarDataAlerta)
			gestorRequired.POST("/processos/:id/alertas", handlers.CreateAlertaManual)
			gestorRequired.POST("/processos/:id/suspender", handlers.SuspenderProcesso)
			gestorRequired.POST("/processos/:id/retomar", handlers.RetomarProcesso)
			gestorRequired.GET("/processos/prazos", handlers.GetProcessosComPrazo)
			// 26/11/2026: relatório de priorização dos deferidos (Luana) — estrelas, datas e comprovantes
			gestorRequired.GET("/relatorios/priorizacao", handlers.GetRelatorioPriorizacao)
			gestorRequired.GET("/relatorios/priorizacao/xlsx", handlers.GetRelatorioPriorizacaoXLSX)
			gestorRequired.PUT("/relatorios/priorizacao/:id", handlers.PutRelatorioPriorizacao)
			gestorRequired.POST("/relatorios/priorizacao/:id/comprovante", handlers.PostComprovanteProcesso)
			gestorRequired.DELETE("/relatorios/priorizacao/comprovante/:idc", handlers.DeleteComprovanteProcesso)
			gestorRequired.GET("/processos/backlog", handlers.GetBacklogProcessos)
			gestorRequired.GET("/processos/:id/cobranca-cache", handlers.GetCobrancaCacheHandler)
			gestorRequired.POST("/agente-recepcao/varredura-emails", handlers.VarrerEmailsRecepcaoHandler)
			gestorRequired.POST("/processos/:id/backlog-check", handlers.ToggleBacklogCheck)
			gestorRequired.GET("/processos/suspensos", handlers.GetProcessosSuspensos)
			gestorRequired.DELETE("/processos/:id", handlers.ExcluirProcessoPermanentemente)
			gestorRequired.POST("/ocr/excel/analyze", handlers.AnalyzeExcelMetric)
			gestorRequired.POST("/ocr/desvio-media", handlers.DesvioMedia)
			gestorRequired.GET("/desvio-kwh-fponta", handlers.ListDesvioKwhFponta)
			gestorRequired.GET("/desvio-kwh-fponta/options", handlers.ListDesvioKwhOptions)
			gestorRequired.POST("/desvio-kwh-fponta/:id/flags", handlers.UpdateDesvioKwhFlags)
			gestorRequired.POST("/desvio-kwh-fponta/:id/create-processo", handlers.CreateProcessoFromDesvioKwh)

			// Fluxo de Ressarcimento
			gestorRequired.POST("/fluxo-ressarcimento/:id", handlers.SalvarFluxoRessarcimento)
			gestorRequired.GET("/fluxo-ressarcimento/:id", handlers.BuscarFluxoRessarcimento)
			gestorRequired.DELETE("/fluxo-ressarcimento/item/:itemId", handlers.DeletarItemFluxoRessarcimento)

			// Faturamento
			gestorRequired.POST("/faturamento/:id", handlers.SalvarFaturamento)
			gestorRequired.GET("/faturamento/:id", handlers.BuscarFaturamento)
			gestorRequired.DELETE("/faturamento/item/:itemId", handlers.DeletarItemFaturamento)
			gestorRequired.GET("/faturamento/:id/stats", handlers.GetFaturamentoStats)

			// E-mails
			gestorRequired.POST("/processos/:id/emails", handlers.EnviarEmailProcesso)
			gestorRequired.GET("/processos/:id/emails", handlers.GetEmailsByProcessoID)
			gestorRequired.POST("/processos/:id/emails/:emailId/read", handlers.MarkEmailProcessoRead)
			gestorRequired.POST("/processos/:id/gerar-cobranca", handlers.GerarCobrancaEmailHandler)
			// e-mails de SR (sem retorno) em lote: vencidos dos Prazos por distribuidora (chat → modal)
			gestorRequired.POST("/processos/cobranca-lote", handlers.CobrancaLoteHandler)

			// Tese técnico-jurídica
			gestorRequired.GET("/processos/:id/tese", handlers.GetTeseHandler)
			gestorRequired.POST("/processos/:id/tese/gerar", handlers.GerarTeseHandler)
			gestorRequired.POST("/processos/:id/tese/salvar", handlers.SalvarTeseHandler)
			gestorRequired.GET("/processos/:id/tese/pdf", handlers.PDFTeseHandler)
			gestorRequired.POST("/processos/:id/tese/enviar-email", handlers.EnviarEmailTeseHandler)
			gestorRequired.POST("/processos/:id/tese/gerar-email", handlers.GerarEmailTeseHandler)

			// Documento (template DOCX)
			gestorRequired.GET("/processos/:id/documento", handlers.GerarDocumentoHandler)

			// Mailbox (Microsoft Graph)
			gestorRequired.GET("/mail/folders", handlers.MailFolders)
			gestorRequired.GET("/mail/messages", handlers.MailMessages)
			gestorRequired.GET("/mail/messages/:id", handlers.MailMessageByID)
			gestorRequired.GET("/mail/messages/:id/mime", handlers.MailMessageMime)
			gestorRequired.GET("/mail/messages/:id/attachments", handlers.MailMessageAttachments)
			gestorRequired.GET("/mail/messages/:id/attachments/:attId/download", handlers.MailMessageAttachmentDownload)
			gestorRequired.POST("/mail/messages/:id/move", handlers.MailMessageMove)
			gestorRequired.POST("/mail/messages/:id/read", handlers.MailMessageSetRead)
			gestorRequired.POST("/mail/messages/:id/read-local", handlers.MailMessageSetReadLocal)
			gestorRequired.POST("/mail/messages/:id/analisar-ia", handlers.MailMessageAnalyzeIA)
			gestorRequired.POST("/mail/messages/:id/reply", handlers.MailMessageReply)
			gestorRequired.POST("/mail/messages/:id/reply-all", handlers.MailMessageReplyAll)
			gestorRequired.POST("/mail/messages/:id/forward", handlers.MailMessageForward)
			gestorRequired.POST("/mail/send", handlers.MailSend)
			gestorRequired.POST("/mail/messages/:id/link-process", handlers.MailMessageLinkProcess)
			gestorRequired.GET("/mail/processes/search", handlers.MailProcessSearch)

			// Auditoria Ilttio (Excel)
			gestorRequired.POST("/ocr/excel", handlers.ImportIlttioExcel)

			// Faturas e filtros
			gestorRequired.GET("/faturas", handlers.GetFaturas)
			gestorRequired.GET("/filtros/empresas", handlers.GetEmpresasParaFiltro)
			gestorRequired.GET("/filtros/concessionarias", handlers.GetConcessionariasParaFiltro)
			gestorRequired.GET("/filtros/tensao", handlers.GetTensaoParaFiltro)

			// Admin - Processos (lista e operações em massa)
			gestorRequired.GET("/admin/processos", handlers.AdminPlanilhaList)
			gestorRequired.GET("/admin/processos/export", handlers.AdminPlanilhaExport)
			gestorRequired.POST("/admin/processos/import", handlers.AdminPlanilhaImport)
			gestorRequired.POST("/admin/processos/bulk-mover", handlers.AdminPlanilhaBulkMover)
			gestorRequired.POST("/admin/processos/bulk-comentario-replace", handlers.AdminPlanilhaBulkComentarioReplace)
			gestorRequired.POST("/admin/processos/recalcular-coluna", handlers.AdminPlanilhaRecalcularColuna)
			gestorRequired.DELETE("/admin/historico/:id", handlers.AdminDeleteHistorico)

			// Admin - Disparar alertas manualmente
			gestorRequired.POST("/admin/alertas/disparar-agora", handlers.DispararAlertasAgora)

			// Admin - Editor completo (processo + mÃ³dulos)
			gestorRequired.POST("/admin/editor/processo", handlers.AdminEditProcesso)
			gestorRequired.GET("/admin/editor/next-id", handlers.AdminNextProcessID)

			// Dashboard
			gestorRequired.GET("/dashboard/stats", dashHandler.Stats)
			gestorRequired.GET("/dashboard/movimentacoes", dashHandler.MovimentacoesPeriodo)
			gestorRequired.GET("/dashboard/changes-24h", dashHandler.MovimentacoesUltimas24h)
			// metricas-batch é usado pela view ATIVOS do Controle de Processos (gestor pode)
			gestorRequired.POST("/relatorios/metricas-batch", handlers.GetRelatoriosMetricasBatch)

			// IA
			gestorRequired.POST("/perguntar-ia", handlers.PerguntaIAHandler)

			// Score de ProgressÃ£o
			gestorRequired.GET("/processos/:id/score", handlers.ScoreProcessoHandler)
			gestorRequired.POST("/admin/score/precalcular", handlers.PrecalcularScoresHandler)

			// Fila de aÃ§Ãµes do dia
			gestorRequired.GET("/acoes-do-dia", handlers.GetAcoesDodia)

			// MenÃ§Ãµes
			gestorRequired.GET("/usuarios/mencoes", handlers.GetUsuariosMencoes)

			// Tags

			// OCR (somente gestor/admin)
			gestorRequired.POST("/ocr/analyze", handlers.OCRAnalyze)
			gestorRequired.POST("/ocr/quick", handlers.OCRQuick)         // Two-stage OCR: Stage 1 (fast extraction)
			gestorRequired.POST("/ocr/interpret", handlers.OCRInterpret) // Two-stage OCR: Stage 2 (interpretation)
			gestorRequired.POST("/ocr/interpret_json", handlers.OCRInterpretJson)

			// Regras de auditoria (CRUD)
			gestorRequired.POST("/rules", handlers.CreateRule)
			gestorRequired.PUT("/rules/:id", handlers.UpdateRule)
			gestorRequired.DELETE("/rules/:id", handlers.DeleteRule)
			gestorRequired.POST("/rules/interpret", handlers.InterpretRule)
			// "Passar a regra no banco" — agenda p/ 00:00 do dia seguinte (reversível)
			gestorRequired.POST("/rules/:id/passar", handlers.PassarRegra)
			gestorRequired.POST("/rules/:id/cancelar-passagem", handlers.CancelarPassagemRegra)
			gestorRequired.POST("/rules/:id/reverter-aplicacao", handlers.ReverterAplicacaoRegra)

			// Catálogo de Regras (fichas F01–F61): texto editável + "Testar" fatura × regras
			// (o teste vai para a fila FT_TESTES_REGRA; o agente claude da VPS processa).
			gestorRequired.GET("/fichas-regras", handlers.ListarFichasRegras)
			gestorRequired.POST("/fichas-regras", handlers.CriarFichaRegra)
			gestorRequired.PUT("/fichas-regras/:codigo", handlers.AtualizarFichaRegra)
			gestorRequired.POST("/fichas-regras/:codigo/melhorar", handlers.MelhorarFichaRegra)
			gestorRequired.GET("/fichas-regras/testes", handlers.ListarTestesSalvos)
			gestorRequired.POST("/fichas-regras/testes", handlers.CriarTesteRegra)
			gestorRequired.GET("/fichas-regras/testes/:id", handlers.StatusTesteRegra)
			gestorRequired.POST("/fichas-regras/testes/:id/cancelar", handlers.CancelarTesteRegra)
			gestorRequired.POST("/fichas-regras/testes/:id/salvar", handlers.SalvarTesteRegra)
			// Parâmetros da ANEEL (tarifas/bandeiras) — "Atualizar agora" na aba ⚡ Usinas
			gestorRequired.POST("/parametros/aneel/importar", handlers.ImportarANEELManual)
		}

		// Aplicação agendada das regras (chamada pelo CRON às 00:00; protegida por
		// header X-Cron-Token == env CRON_TOKEN, sem JWT pois o cron não tem sessão).
		apiV1.POST("/rules/aplicar-agendadas", handlers.AplicarRegrasAgendadas)
		// Importação diária das tarifas/bandeiras da ANEEL (cron da VPS, mesmo X-Cron-Token)
		apiV1.POST("/parametros/aneel/importar-cron", handlers.ImportarANEELCron)
		// Regras de água (pico FA02 e sem medição FA05) — o worker chama depois do agua_sync (mesmo X-Cron-Token)
		apiV1.POST("/agua/regras/aplicar", handlers.AplicarRegrasAguaCron)
		// Áudio da voz do chat por id aleatório e temporário (5 min). Público porque o elemento
		// <audio> não envia o header Authorization; quem gera o áudio é a rota autenticada /voz/falar.
		apiV1.GET("/voz/audio/:id", handlers.AudioVoz)

		// ------------------------- Admin only -------------------------
		// Recursos restritos a administradores (Histórico global, Métricas
		// executivas, Editor administrativo). Gestor recebe 403.
		adminOnly := apiV1.Group("/")
		adminOnly.Use(middleware.AuthMiddleware(), middleware.StrictAdminMiddleware())
		{
			// Tarefas da VPS pela tela (página /tarefas): pdf_pipeline e agua_sync → fila do worker/run_jobs.py
			adminOnly.GET("/tarefas-vps", handlers.ListarTarefasVPS)
			adminOnly.GET("/tarefas-vps/qualidade", handlers.QualidadeAmostraTarefas)
			adminOnly.GET("/tarefas-vps/situacao", handlers.SituacaoTarefaVPS)
			adminOnly.GET("/claro-pdp/codigo", handlers.CodigoPDPClaroHandler)
			// Fila dos zips da Claro na VPS (a extensão manda o link; o servidor baixa; worker/job_claro.sh processa)
			adminOnly.GET("/claro-pdp/fila", handlers.ClaroFilaEstado)
			adminOnly.POST("/claro-pdp/fila/link", handlers.ClaroFilaLink)
			adminOnly.GET("/claro-pdp/fila/arquivo", handlers.ClaroFilaArquivo)
			adminOnly.POST("/claro-pdp/fila/parte", handlers.ClaroFilaParte)
			adminOnly.POST("/tarefas-vps/:job", handlers.RodarTarefaVPS)

			// Histórico global (página /historico)
			adminOnly.GET("/historico", handlers.HistoricoRecent)
			adminOnly.GET("/requisicoes/historico", handlers.HistoricoRecent)

			// Métricas executivas (página /dashboard)
			adminOnly.GET("/relatorios/metricas", handlers.GetRelatoriosMetricas)
			adminOnly.GET("/relatorios/kanban-composicao", handlers.GetKanbanComposicao)
			adminOnly.GET("/relatorios/tempo-resposta-protocolos", handlers.GetTempoRespostaProtocolos)
			adminOnly.PUT("/informativo", handlers.AtualizarInformativo)
		}
	}

	// ============================================================
	// API v2 — Controle de Processos refatorado (banco db_ressarcimento_v2)
	// ------------------------------------------------------------
	// Roda em paralelo ao v1. Lê/escreve no banco novo via database.DB_V2.
	// Frontend correspondente: /controle-processos-v2 (ControleProcessosV2.jsx)
	// Contrato: protótipos/banco_novo_local/API_V2_CONTRATO.md
	// ============================================================
	apiV2 := r.Group("/api/v2")
	{
		// Públicas (sem AuthMiddleware) — login/logout/register
		handlersV2.RegisterAuthRoutesPublic(apiV2)
		// Login por código do autenticador (TOTP) — alternativa ao link por e-mail; mesmo limite por IP do login.
		apiV2.POST("/auth/totp/login", middleware.AuthRateLimit(), handlersV2.TOTPLogin)

		// Autenticadas
		authV2 := apiV2.Group("/")
		authV2.Use(middleware.AuthMiddleware())
		{
			handlersV2.RegisterAuthRoutesAuthed(authV2)
			handlersV2.RegisterReadRoutes(authV2)
			handlersV2.RegisterWriteRoutes(authV2)
		}
	}

	// ============================================================
	// Compatibilidade: espelho em /api (LEGADO — deprecado)
	// Migre para /api/v1. Este grupo será removido em versão futura.
	// ============================================================
	r.Use(func(c *gin.Context) {
		if len(c.Request.URL.Path) >= 4 && c.Request.URL.Path[:4] == "/api" &&
			(len(c.Request.URL.Path) < 8 || c.Request.URL.Path[:8] != "/api/v1/") {
			c.Header("Deprecation", "true")
			c.Header("Sunset", "2026-12-31")
			c.Header("Link", `</api/v1/>; rel="successor-version"`)
		}
		c.Next()
	})
	api := r.Group("/api")
	{
		api.GET("/healthz", func(c *gin.Context) { c.JSON(200, gin.H{"ok": true}) })
		api.GET("/alertas/stream", middleware.AuthOrQueryToken(), handlers.StreamAlertas)
		api.GET("/events", middleware.AuthOrQueryToken(), handlers.StreamGlobalEvents)
		api.GET("/processos/:id/events", middleware.AuthOrQueryToken(), handlers.StreamProcessoEvents)
		api.GET("/anexos/:anexoId/download", middleware.AuthOrQueryToken(), handlers.DownloadAnexoByID)

		// Mailbox (Microsoft Graph) - legado /api
		api.GET("/mail/folders", middleware.AuthOrQueryToken(), handlers.MailFolders)
		api.GET("/mail/messages", middleware.AuthOrQueryToken(), handlers.MailMessages)
		api.GET("/mail/messages/:id", middleware.AuthOrQueryToken(), handlers.MailMessageByID)
		api.GET("/mail/messages/:id/mime", middleware.AuthOrQueryToken(), handlers.MailMessageMime)
		api.GET("/mail/messages/:id/attachments", middleware.AuthOrQueryToken(), handlers.MailMessageAttachments)
		api.GET("/mail/messages/:id/attachments/:attId/download", middleware.AuthOrQueryToken(), handlers.MailMessageAttachmentDownload)
		api.POST("/mail/messages/:id/move", middleware.AuthOrQueryToken(), handlers.MailMessageMove)
		api.POST("/mail/messages/:id/read", middleware.AuthOrQueryToken(), handlers.MailMessageSetRead)
		api.POST("/mail/messages/:id/read-local", middleware.AuthOrQueryToken(), handlers.MailMessageSetReadLocal)
		api.POST("/mail/messages/:id/analisar-ia", middleware.AuthOrQueryToken(), handlers.MailMessageAnalyzeIA)
		api.POST("/mail/messages/:id/reply", middleware.AuthOrQueryToken(), handlers.MailMessageReply)
		api.POST("/mail/messages/:id/reply-all", middleware.AuthOrQueryToken(), handlers.MailMessageReplyAll)
		api.POST("/mail/messages/:id/forward", middleware.AuthOrQueryToken(), handlers.MailMessageForward)
		api.POST("/mail/send", middleware.AuthOrQueryToken(), handlers.MailSend)
		api.POST("/mail/messages/:id/link-process", middleware.AuthOrQueryToken(), handlers.MailMessageLinkProcess)
		api.GET("/mail/processes/search", middleware.AuthOrQueryToken(), handlers.MailProcessSearch)

		// OCR CHAT legado (mesmo comportamento de /api/v1)
		api.POST("/ocr/chat",
			middleware.AuthOrQueryToken(),
			middleware.OCRChatRateLimit(),
			handlers.OCRChat,
		)

		// DiagnÃ³stico legado
		api.GET("/whoami", middleware.AuthOrQueryToken(), func(c *gin.Context) {
			uid, _ := c.Get("userID")
			userName, _ := c.Get("userName")
			role, _ := c.Get("role")
			userTipo, _ := c.Get("userTipoConta")
			c.JSON(200, gin.H{
				"userID":        uid,
				"userName":      userName,
				"role":          role,
				"userTipoConta": userTipo,
			})
		})

		// 09/12/2026: mesmo limite por endereço do /api/v1 (antes a rota antiga contornava o limite)
		api.POST("/register", middleware.AuthRateLimit(), handlers.Register)
		api.POST("/login", middleware.AuthRateLimit(), handlers.Login)
		api.POST("/logout", handlers.Logout)

		// /uc/:numero e /uc/:numero/faturas movidos para o grupo autenticado abaixo
		api.GET("/departamentos", handlers.GetDepartamentos)

		authRequired := api.Group("/")
		authRequired.Use(middleware.AuthMiddleware())
		{
			// 09/12/2026: alterar/apagar alerta exigem login (eram públicas na rota antiga /api)
			authRequired.PUT("/alertas/:id", handlers.UpdateAlerta)
			authRequired.DELETE("/alertas/:id", handlers.DeleteAlerta)
			// /historico e /requisicoes/historico movidos para adminOnly (legado também)
			authRequired.POST("/requisicoes", handlers.CreateRequisicaoPersist)
			authRequired.GET("/requisicoes/departamento", handlers.GetRequisicoesDepartamento)
			authRequired.GET("/alertas", handlers.GetAlertas)
			authRequired.POST("/alertas", handlers.CreateAlerta)
			authRequired.POST("/alertas/marcar-lido", handlers.MarcarAlertaComoLido)
			authRequired.POST("/feedback", handlers.CreateFeedback)
			authRequired.POST("/ai/resumo/feedback", handlers.CreateResumoFeedback)
			authRequired.GET("/tipos-irregularidade", handlers.GetTiposIrregularidade)
			authRequired.GET("/tipos-irregularidade/:tipoID/subtipos", handlers.GetSubtiposIrregularidade)

			// Dashboard de deferidos (legado, autenticado)
			authRequired.GET("/dashboard/deferidos", handlers.GetDashboardDeferidos)

			// HistÃ³rico (legado, qualquer usuÃ¡rio autenticado)
			authRequired.GET("/requisicoes/:id/historico", handlers.GetHistoricoByRequisicaoID)
			authRequired.GET("/processos/:id/historico", handlers.GetHistoricoMovimentacoes)

			// Movidos de público -> autenticado (expunham CNPJ/endereço/link de fatura)
			authRequired.GET("/uc/:numero", handlers.GetUCByNumero)
			authRequired.GET("/uc/:numero/faturas", handlers.GetFaturasByUC)
		}

		gestorRequired := api.Group("/")
		gestorRequired.Use(middleware.AuthMiddleware(), middleware.GestorMiddleware())
		{
			gestorRequired.GET("/requisicoes", handlers.GetAllRequisicoes)
			gestorRequired.GET("/requisicoes/:id", handlers.GetRequisicaoByID)
			gestorRequired.GET("/requisicoes/:id/faturas", handlers.GetFaturasSelecionadasByRequisicaoID)
			gestorRequired.POST("/requisicoes/:id/update", handlers.UpdateRequisicaoCompleta)
			gestorRequired.GET("/requisicoes/:id/anexos", handlers.GetAnexosByRequisicaoID)
			gestorRequired.POST("/requisicoes/:id/anexos", handlers.AddAnexoByRequisicaoID)
			gestorRequired.DELETE("/requisicoes/:id/anexos/:anexoId", handlers.DeleteAnexoByRequisicaoID)

			gestorRequired.GET("/processos/kanban", handlers.GetProcessosKanban)
			gestorRequired.GET("/processos/kanban-fast", procHandler.KanbanFast)
			registerGestorHistoricoRoutes(gestorRequired)
			gestorRequired.GET("/processos/:id/deferimento", handlers.GetDeferimentoByProcesso)
			gestorRequired.POST("/processos/:id/movimentar", handlers.MovimentarProcesso)
			gestorRequired.POST("/processos/:id/comentar", handlers.ComentarProcesso)
			gestorRequired.POST("/processos/:id/descartar", handlers.DescartarProcesso)
			gestorRequired.POST("/processos/:id/alerta", handlers.SalvarDataAlerta)
			gestorRequired.POST("/processos/:id/alertas", handlers.CreateAlertaManual)
			gestorRequired.POST("/processos/:id/suspender", handlers.SuspenderProcesso)
			gestorRequired.POST("/processos/:id/retomar", handlers.RetomarProcesso)
			gestorRequired.GET("/processos/prazos", handlers.GetProcessosComPrazo)
			// 26/11/2026: relatório de priorização dos deferidos (Luana) — estrelas, datas e comprovantes
			gestorRequired.GET("/relatorios/priorizacao", handlers.GetRelatorioPriorizacao)
			gestorRequired.GET("/relatorios/priorizacao/xlsx", handlers.GetRelatorioPriorizacaoXLSX)
			gestorRequired.PUT("/relatorios/priorizacao/:id", handlers.PutRelatorioPriorizacao)
			gestorRequired.POST("/relatorios/priorizacao/:id/comprovante", handlers.PostComprovanteProcesso)
			gestorRequired.DELETE("/relatorios/priorizacao/comprovante/:idc", handlers.DeleteComprovanteProcesso)
			gestorRequired.GET("/processos/backlog", handlers.GetBacklogProcessos)
			gestorRequired.GET("/processos/:id/cobranca-cache", handlers.GetCobrancaCacheHandler)
			gestorRequired.POST("/agente-recepcao/varredura-emails", handlers.VarrerEmailsRecepcaoHandler)
			gestorRequired.POST("/processos/:id/backlog-check", handlers.ToggleBacklogCheck)
			gestorRequired.GET("/processos/suspensos", handlers.GetProcessosSuspensos)
			gestorRequired.DELETE("/processos/:id", handlers.ExcluirProcessoPermanentemente)

			gestorRequired.POST("/fluxo-ressarcimento/:id", handlers.SalvarFluxoRessarcimento)
			gestorRequired.GET("/fluxo-ressarcimento/:id", handlers.BuscarFluxoRessarcimento)
			gestorRequired.DELETE("/fluxo-ressarcimento/item/:itemId", handlers.DeletarItemFluxoRessarcimento)

			gestorRequired.POST("/faturamento/:id", handlers.SalvarFaturamento)
			gestorRequired.GET("/faturamento/:id", handlers.BuscarFaturamento)
			gestorRequired.DELETE("/faturamento/item/:itemId", handlers.DeletarItemFaturamento)
			gestorRequired.GET("/faturamento/:id/stats", handlers.GetFaturamentoStats)

			gestorRequired.POST("/processos/:id/emails", handlers.EnviarEmailProcesso)
			gestorRequired.GET("/processos/:id/emails", handlers.GetEmailsByProcessoID)
			gestorRequired.POST("/processos/:id/emails/:emailId/read", handlers.MarkEmailProcessoRead)

			// Tese técnico-jurídica
			gestorRequired.GET("/processos/:id/tese", handlers.GetTeseHandler)
			gestorRequired.POST("/processos/:id/tese/gerar", handlers.GerarTeseHandler)
			gestorRequired.POST("/processos/:id/tese/salvar", handlers.SalvarTeseHandler)
			gestorRequired.GET("/processos/:id/tese/pdf", handlers.PDFTeseHandler)
			gestorRequired.POST("/processos/:id/tese/enviar-email", handlers.EnviarEmailTeseHandler)
			gestorRequired.POST("/processos/:id/tese/gerar-email", handlers.GerarEmailTeseHandler)

			// Documento (template DOCX)
			gestorRequired.GET("/processos/:id/documento", handlers.GerarDocumentoHandler)

			gestorRequired.GET("/faturas", handlers.GetFaturas)

			gestorRequired.GET("/dashboard/stats", dashHandler.Stats)
			gestorRequired.GET("/dashboard/movimentacoes", dashHandler.MovimentacoesPeriodo)
			gestorRequired.GET("/dashboard/changes-24h", dashHandler.MovimentacoesUltimas24h)
			gestorRequired.GET("/search/global", handlers.SearchGlobal)

			gestorRequired.POST("/perguntar-ia", handlers.PerguntaIAHandler)

			// Score de ProgressÃ£o (novo)
			gestorRequired.GET("/processos/:id/score", handlers.ScoreProcessoHandler)
			gestorRequired.POST("/admin/score/precalcular", handlers.PrecalcularScoresHandler)

			// Fila de aÃ§Ãµes do dia
			gestorRequired.GET("/acoes-do-dia", handlers.GetAcoesDodia)

			gestorRequired.GET("/usuarios/mencoes", handlers.GetUsuariosMencoes)
		}

		// ------------------------- Admin only (legado) -------------------------
		adminOnly := api.Group("/")
		adminOnly.Use(middleware.AuthMiddleware(), middleware.StrictAdminMiddleware())
		{
			adminOnly.GET("/historico", handlers.HistoricoRecent)
			adminOnly.GET("/requisicoes/historico", handlers.HistoricoRecent)
		}
	}

	// Raiz simples para liveness checks e para evitar 404 em "/"
	r.GET("/", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"ok": true}) })

	return r
}
