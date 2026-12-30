package database

import (
	"database/sql"
	"fmt"
	"log"
)

// runAdditiveMigrations aplica, NO BOOT (inclusive em produção), apenas DDL
// ADITIVO e idempotente: CREATE TABLE IF NOT EXISTS, ADD COLUMN (se faltar) e
// CREATE INDEX (se faltar). NUNCA faz DROP / ALTER destrutivo — por isso é
// seguro rodar a cada startup.
//
// Motivo: o deploy não roda `migrate up` automaticamente e o bloco legado fica
// desligado em prod (SURE_LEGACY_AUTO_MIGRATE). Sem isto, toda mudança de schema
// dependeria de alguém rodar o golang-migrate à mão — e não roda. Então as
// mudanças ADITIVAS entram aqui e se aplicam sozinhas no deploy.
//
// COMO ADICIONAR uma mudança futura: acrescente UMA linha abaixo usando os
// helpers (addColumnIfMissing / createTableIfNotExists / createIndexIfMissing).
// Regra de ouro: só ADITIVO. Remoção de coluna/tabela ou mudança de tipo NÃO
// entram aqui — isso vai como migração versionada (golang-migrate) revisada.
func runAdditiveMigrations(db *sql.DB) error {
	if db == nil {
		return fmt.Errorf("db nil")
	}
	// Advisory lock: evita duas instâncias aplicando DDL ao mesmo tempo. Se não
	// conseguir, só pula (não bloqueia o boot) — outra instância está cuidando.
	release, err := acquireMigrateLock(db, 30)
	if err != nil {
		log.Printf("[migrate-aditivo] pulando (lock indisponível): %v", err)
		return nil
	}
	defer release()

	// ── Login: "Entrar com Microsoft" (Entra ID) + link mágico ───────────────
	addColumnIfMissing(db, "DM_USUARIO", "ms_oid", "VARCHAR(64)")
	addColumnIfMissing(db, "DM_USUARIO", "ms_email", "VARCHAR(255)")
	// perfil de quem pediu (o worker aplica a regra de valor do solicitante) — 21/10/2026
	addColumnIfMissing(db, "FT_SOLICITACOES", "perfil_solicitante", "VARCHAR(20)")
	// rejeição de água guarda a chave do apontamento: o motor de regras de água não o recria (03/11/2026)
	addColumnIfMissing(db, "FATURA_AGUA_REJEICOES", "cod_empresa", "INT")
	addColumnIfMissing(db, "FATURA_AGUA_REJEICOES", "cod_uc", "BIGINT")
	addColumnIfMissing(db, "FATURA_AGUA_REJEICOES", "mes_referencia", "DATE")
	addColumnIfMissing(db, "FATURA_AGUA_REJEICOES", "ficha", "VARCHAR(8)")
	// resultado era TEXT (64 KB): a lista da página Protocolos ANEEL (1.200+ linhas) não cabia.
	// Só alarga (TEXT → MEDIUMTEXT), não mexe em dado; roda uma vez (depois o tipo já é mediumtext).
	var tipoResultado string
	db.QueryRow(`SELECT DATA_TYPE FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'FT_SOLICITACOES' AND COLUMN_NAME = 'resultado'`).Scan(&tipoResultado)
	if tipoResultado == "text" {
		if _, err := db.Exec("ALTER TABLE FT_SOLICITACOES MODIFY resultado MEDIUMTEXT NULL"); err != nil {
			log.Printf("[migrate-aditivo] resultado MEDIUMTEXT: %v", err)
		}
	}
	// Quem entra por link/Microsoft não tem senha: o INSERT grava senha_hash NULL. Em PROD a
	// coluna era NOT NULL → todo usuário NOVO caía em "Erro interno ao entrar" (15/10/2026).
	// MODIFY para NULL é idempotente e não altera dado nenhum.
	if _, err := db.Exec("ALTER TABLE DM_USUARIO MODIFY senha_hash VARCHAR(255) NULL"); err != nil {
		log.Printf("[migrate-aditivo] senha_hash NULL: %v", err)
	}
	// Login por código do autenticador (TOTP), alternativa ao link por e-mail (12/11/2026).
	// Segredo cifrado (AES-GCM) + pendente até o 1º código confirmar; último passo usado barra reuso;
	// recuperação guarda só os hashes dos 8 códigos.
	addColumnIfMissing(db, "DM_USUARIO", "totp_segredo", "VARCHAR(255)")
	addColumnIfMissing(db, "DM_USUARIO", "totp_pendente", "VARCHAR(255)")
	addColumnIfMissing(db, "DM_USUARIO", "totp_ativo", "TINYINT(1)")
	addColumnIfMissing(db, "DM_USUARIO", "totp_ultimo_passo", "BIGINT")
	addColumnIfMissing(db, "DM_USUARIO", "totp_recuperacao", "TEXT")
	// Status × histórico (12/11/2026): backup de cada correção feita pela tela Tarefas do sistema.
	createTableIfNotExists(db, "FT_STATUS_RECONCILIACAO", `
		CREATE TABLE IF NOT EXISTS FT_STATUS_RECONCILIACAO (
		  id INT AUTO_INCREMENT PRIMARY KEY,
		  id_processo INT NOT NULL,
		  direcao VARCHAR(16) NOT NULL,
		  antes_json MEDIUMTEXT NULL,
		  depois_json TEXT NULL,
		  id_usuario INT NULL,
		  criado_em DATETIME NOT NULL,
		  KEY idx_recon_processo (id_processo)
		)`)
	// Notas do analista por fatura da FDE: sobrevivem à reconstrução diária da lista de Auditados (23/12/2026).
	createTableIfNotExists(db, "FATURA_AUDITADOS_NOTAS", `
		CREATE TABLE IF NOT EXISTS FATURA_AUDITADOS_NOTAS (
		  id            BIGINT   NOT NULL,
		  observacao    TEXT     NULL,
		  atualizado_em DATETIME NOT NULL,
		  PRIMARY KEY (id)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_MAGIC_LINKS", `
		CREATE TABLE IF NOT EXISTS FT_MAGIC_LINKS (
		  jti         VARCHAR(64)  NOT NULL,
		  email       VARCHAR(255) NOT NULL,
		  expires_at  DATETIME     NOT NULL,
		  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (jti),
		  KEY idx_magic_expires (expires_at)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createIndexIfMissing(db, "DM_USUARIO", "uq_dm_usuario_ms_oid",
		"CREATE UNIQUE INDEX uq_dm_usuario_ms_oid ON DM_USUARIO (ms_oid)")

	// ── Conferência visual das faturas de água (PDF × banco) — 26/10/2026 ───
	// Uma linha por apontamento conferido (id = FATURA_APONTAMENTOS_AGUA_AUDITADOS.id).
	createTableIfNotExists(db, "FATURA_AGUA_CONFERENCIA", `
		CREATE TABLE IF NOT EXISTS FATURA_AGUA_CONFERENCIA (
		  id            BIGINT      NOT NULL,
		  veredito      VARCHAR(20) NOT NULL,
		  observacao    TEXT        NULL,
		  consumo_pdf   DECIMAL(14,2) NULL,
		  conferido_por VARCHAR(100) NULL,
		  conferido_em  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	// causa do pico (erro da concessionária, vazamento, troca de hidrômetro, consumo alto medido) e se o valor
	// precisa ser refeito com o m³ da fatura
	addColumnIfMissing(db, "FATURA_AGUA_CONFERENCIA", "causa", "VARCHAR(30) NULL")
	addColumnIfMissing(db, "FATURA_AGUA_CONFERENCIA", "recalcular", "TINYINT(1) NULL")
	// o que a fatura diz sobre vazamento (constatado / alerta do mês / aviso genérico / sem aviso) e o trecho
	addColumnIfMissing(db, "FATURA_AGUA_CONFERENCIA", "evidencia", "VARCHAR(30) NULL")
	addColumnIfMissing(db, "FATURA_AGUA_CONFERENCIA", "texto_aviso", "VARCHAR(255) NULL")

	// ── Rejeição por regra — 02/11/2026 ─────────────────────────────────────
	// regras que o analista rejeitou ("F02,F05"); NULL = rejeição antiga, vale para F01–F05.
	// Regra nova que aponte outra coisa na fatura faz ela voltar à lista (handlers/rejeicao_regras.go).
	addColumnIfMissing(db, "FATURA_REANALISES", "regras_rejeitadas", "VARCHAR(255)")

	// ── Rotinas (#rotina no chat) + lembretes com hora — 21/10/2026 ─────────
	// Rotina nasce aguardando aprovação do admin; usuário desligado → desativada (nunca apagada).
	createTableIfNotExists(db, "FT_ROTINAS", `
		CREATE TABLE IF NOT EXISTS FT_ROTINAS (
		  id_rotina       INT          NOT NULL AUTO_INCREMENT,
		  id_usuario      INT          NOT NULL,
		  nome_usuario    VARCHAR(255) NULL,
		  texto_original  TEXT         NULL,
		  op              VARCHAR(40)  NOT NULL,
		  params_json     TEXT         NULL,
		  tipo            VARCHAR(12)  NOT NULL DEFAULT 'recorrente',
		  horarios        VARCHAR(255) NULL,
		  dias            VARCHAR(40)  NULL,
		  resumo          TEXT         NULL,
		  status          VARCHAR(30)  NOT NULL DEFAULT 'aguardando_aprovacao',
		  aprovado_por    INT          NULL,
		  aprovado_em     DATETIME     NULL,
		  desativado_por  INT          NULL,
		  desativado_em   DATETIME     NULL,
		  motivo_status   VARCHAR(255) NULL,
		  ultima_execucao DATETIME     NULL,
		  criado_em       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id_rotina),
		  KEY idx_rotinas_status (status),
		  KEY idx_rotinas_usuario (id_usuario)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_ROTINA_EXECUCOES", `
		CREATE TABLE IF NOT EXISTS FT_ROTINA_EXECUCOES (
		  id_execucao   INT          NOT NULL AUTO_INCREMENT,
		  id_rotina     INT          NOT NULL,
		  slot          DATETIME     NOT NULL,
		  iniciado_em   DATETIME     NULL,
		  terminado_em  DATETIME     NULL,
		  status        VARCHAR(20)  NOT NULL DEFAULT 'rodando',
		  resumo        VARCHAR(500) NULL,
		  detalhe_json  MEDIUMTEXT   NULL,
		  desfeito_por  INT          NULL,
		  desfeito_em   DATETIME     NULL,
		  PRIMARY KEY (id_execucao),
		  UNIQUE KEY uq_rotina_slot (id_rotina, slot)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_ROTINA_EVENTOS", `
		CREATE TABLE IF NOT EXISTS FT_ROTINA_EVENTOS (
		  id               INT          NOT NULL AUTO_INCREMENT,
		  id_rotina        INT          NULL,
		  id_usuario_dono  INT          NOT NULL,
		  id_usuario_ator  INT          NULL,
		  nome_ator        VARCHAR(255) NULL,
		  evento           VARCHAR(30)  NOT NULL,
		  detalhe          VARCHAR(500) NULL,
		  criado_em        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id),
		  KEY idx_rot_ev_dono (id_usuario_dono),
		  KEY idx_rot_ev_ator (id_usuario_ator)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	// lembrete com hora: o e-mail sai na hora marcada (rotinas.DespacharLembretes), não às 08:05
	addColumnIfMissing(db, "FT_ALERTAS", "hora_alerta", "VARCHAR(5)")
	addColumnIfMissing(db, "FT_ALERTAS", "criado_por", "INT")
	// sininho: o aviso só para de alertar quando a pessoa aperta "Ciente" (quando ela confirmou) — 28/10/2026
	addColumnIfMissing(db, "FT_ALERTAS", "ciente_em", "DATETIME")

	// ── Protocolos ANEEL: acompanhamento a cada 1h + tarefas — 25/10/2026 ───
	// Protocolo citado em mais de um processo fica status_vinculo='confirmar' (admin decide).
	createTableIfNotExists(db, "FT_PROTOCOLOS_ANEEL", `
		CREATE TABLE IF NOT EXISTS FT_PROTOCOLOS_ANEEL (
		  id                     INT          NOT NULL AUTO_INCREMENT,
		  protocolo              VARCHAR(20)  NOT NULL,
		  protocolo_num          VARCHAR(13)  NOT NULL,
		  id_processo            INT          NULL,
		  status_vinculo         VARCHAR(20)  NOT NULL DEFAULT 'vinculado',
		  origem                 VARCHAR(20)  NOT NULL,
		  id_historico_origem    INT          NULL,
		  id_usuario_responsavel INT          NULL,
		  situacao               VARCHAR(255) NULL,
		  ultimo_andamento       TEXT         NULL,
		  ultima_mudanca_em      DATETIME     NULL,
		  ultima_verificacao_em  DATETIME     NULL,
		  ultima_fonte           VARCHAR(20)  NULL,
		  conteudo_hash          VARCHAR(64)  NULL,
		  ativo                  TINYINT      NOT NULL DEFAULT 1,
		  criado_por             INT          NULL,
		  criado_em              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id),
		  UNIQUE KEY uq_prot_proc (protocolo_num, id_processo),
		  KEY idx_prot_processo (id_processo),
		  KEY idx_prot_ativo (ativo, ultima_verificacao_em)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_PROTOCOLO_EVENTOS", `
		CREATE TABLE IF NOT EXISTS FT_PROTOCOLO_EVENTOS (
		  id                 INT          NOT NULL AUTO_INCREMENT,
		  protocolo_num      VARCHAR(13)  NOT NULL,
		  fonte              VARCHAR(20)  NOT NULL,
		  situacao_anterior  VARCHAR(255) NULL,
		  situacao_nova      VARCHAR(255) NULL,
		  andamento          TEXT         NULL,
		  id_mail_message    BIGINT       NULL,
		  ocorrido_em        DATETIME     NULL,
		  detectado_em       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id),
		  KEY idx_prot_ev_num (protocolo_num, detectado_em),
		  UNIQUE KEY uq_prot_ev_mail (protocolo_num, id_mail_message)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_TAREFAS", `
		CREATE TABLE IF NOT EXISTS FT_TAREFAS (
		  id_tarefa              INT          NOT NULL AUTO_INCREMENT,
		  tipo                   VARCHAR(40)  NOT NULL,
		  titulo                 VARCHAR(255) NOT NULL,
		  descricao              TEXT         NULL,
		  id_processo            INT          NULL,
		  protocolo_num          VARCHAR(13)  NULL,
		  id_evento              INT          NULL,
		  id_usuario_responsavel INT          NULL,
		  direcionado_por        INT          NULL,
		  direcionado_em         DATETIME     NULL,
		  status                 VARCHAR(20)  NOT NULL DEFAULT 'aberta',
		  concluida_em           DATETIME     NULL,
		  comentario_conclusao   TEXT         NULL,
		  criado_em              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id_tarefa),
		  KEY idx_tarefas_status (status, id_usuario_responsavel),
		  KEY idx_tarefas_processo (id_processo)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	// "Ciente" de quem recebeu a tarefa, dado no Histórico de protocolos do sininho — 29/10/2026
	addColumnIfMissing(db, "FT_TAREFAS", "ciente_em", "DATETIME")

	// regra automática: tipo de mudança do protocolo ANEEL → analista que recebe a tarefa
	createTableIfNotExists(db, "FT_TAREFAS_REGRAS", `
		CREATE TABLE IF NOT EXISTS FT_TAREFAS_REGRAS (
		  chave                  VARCHAR(40) NOT NULL,
		  id_usuario_responsavel INT         NULL,
		  atualizado_por         INT         NULL,
		  atualizado_em          DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		  PRIMARY KEY (chave)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// WhatsApp do departamento (QR code): mensagens monitoradas no sistema + grupo que recebe os avisos
	createTableIfNotExists(db, "FT_WHATSAPP_CONFIG", `
		CREATE TABLE IF NOT EXISTS FT_WHATSAPP_CONFIG (
		  chave          VARCHAR(40)  NOT NULL,
		  valor          VARCHAR(255) NULL,
		  atualizado_por INT          NULL,
		  atualizado_em  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		  PRIMARY KEY (chave)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_WHATSAPP_MENSAGENS", `
		CREATE TABLE IF NOT EXISTS FT_WHATSAPP_MENSAGENS (
		  id                 BIGINT       NOT NULL AUTO_INCREMENT,
		  wa_id              VARCHAR(80)  NULL,
		  chat               VARCHAR(80)  NOT NULL,
		  chat_nome          VARCHAR(255) NULL,
		  grupo              TINYINT(1)   NOT NULL DEFAULT 0,
		  remetente          VARCHAR(40)  NULL,
		  remetente_nome     VARCHAR(255) NULL,
		  de_mim             TINYINT(1)   NOT NULL DEFAULT 0,
		  origem             VARCHAR(20)  NOT NULL DEFAULT 'whatsapp',
		  tipo               VARCHAR(20)  NOT NULL DEFAULT 'texto',
		  texto              TEXT         NULL,
		  enviada_em         DATETIME     NOT NULL,
		  id_usuario_destino INT          NULL,
		  enviado_por        INT          NULL,
		  status_envio       VARCHAR(10)  NOT NULL DEFAULT 'ok',
		  erro               VARCHAR(500) NULL,
		  criado_em          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id),
		  UNIQUE KEY uq_wa_id (wa_id),
		  KEY idx_wa_chat (chat, enviada_em),
		  KEY idx_wa_data (enviada_em)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// Saúde das rotinas (melhoria 5, 13/11/2026): sinal de vida + execuções das rotinas do cron da VPS
	// (worker/registrar_execucao.py) e do agendador do backend (pacote saude); avisos já dados ao responsável.
	createTableIfNotExists(db, "FT_ROTINAS_HEARTBEAT", `
		CREATE TABLE IF NOT EXISTS FT_ROTINAS_HEARTBEAT (
		  rotina      VARCHAR(40) NOT NULL,
		  ultimo_ping DATETIME    NOT NULL,
		  host        VARCHAR(60) NULL,
		  PRIMARY KEY (rotina)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_ROTINAS_EXECUCOES", `
		CREATE TABLE IF NOT EXISTS FT_ROTINAS_EXECUCOES (
		  id        BIGINT       NOT NULL AUTO_INCREMENT,
		  rotina    VARCHAR(40)  NOT NULL,
		  inicio    DATETIME     NOT NULL,
		  fim       DATETIME     NULL,
		  status    VARCHAR(10)  NOT NULL DEFAULT 'rodando',
		  rc        INT          NULL,
		  resumo    VARCHAR(500) NULL,
		  host      VARCHAR(60)  NULL,
		  criado_em DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
		  PRIMARY KEY (id),
		  KEY idx_rotina_inicio (rotina, inicio),
		  KEY idx_rotina_status (rotina, status)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	createTableIfNotExists(db, "FT_ROTINAS_AVISOS", `
		CREATE TABLE IF NOT EXISTS FT_ROTINAS_AVISOS (
		  rotina        VARCHAR(40) NOT NULL,
		  ultimo_estado VARCHAR(10) NOT NULL,
		  ultimo_aviso  DATETIME    NOT NULL,
		  PRIMARY KEY (rotina)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// WhatsApp (13/11/2026): anexos das mensagens baixados para WHATSAPP_DIR/midia (ver whatsapp/anexos.go)
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_status", "VARCHAR(12)")
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_caminho", "VARCHAR(300)")
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_mime", "VARCHAR(100)")
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_nome", "VARCHAR(255)")
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_tamanho", "INT")
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_erro", "VARCHAR(200)")
	addColumnIfMissing(db, "FT_WHATSAPP_MENSAGENS", "anexo_proto", "MEDIUMBLOB")

	// Confiança por fontes (17/11/2026, worker/engine/confirmacao.py): por campo, quantas fontes independentes
	// confirmam o valor extraído (física da fatura, itens, histórico, dígito verificador, origem sgeeasy, fatura
	// anterior da UC) e as divergências. As regras do motor apontam forte com n ≥ 2 e só alertam com n = 1.
	addColumnIfMissing(db, "FATURA_DADOS_EXTRAIDOS", "confianca_json", "TEXT")

	// Leitura visual (16/11/2026, etapa 3 da captura de alto nível): uma linha por fatura lida pelo
	// claude -p na VPS (worker/engine/leitura_visual.py) — resposta, validação, colunas que fecharam,
	// valores anteriores (desfazer) e status (ok / parcial / falhou / erro / humano = fila de revisão).
	createTableIfNotExists(db, "FT_LEITURA_VISUAL", `
		CREATE TABLE IF NOT EXISTS FT_LEITURA_VISUAL (
		  id_fatura      INT          NOT NULL,
		  uid            VARCHAR(200) NULL,
		  tentativas     INT          NOT NULL DEFAULT 0,
		  status         VARCHAR(12)  NOT NULL,
		  modelo         VARCHAR(40)  NULL,
		  resposta_json  JSON         NULL,
		  validacao_json JSON         NULL,
		  colunas_json   JSON         NULL,
		  antes_json     JSON         NULL,
		  gravado        TINYINT(1)   NOT NULL DEFAULT 0,
		  erro           VARCHAR(500) NULL,
		  revisado_por   INT          NULL,
		  revisado_em    DATETIME     NULL,
		  criado_em      DATETIME     NOT NULL,
		  atualizado_em  DATETIME     NOT NULL,
		  PRIMARY KEY (id_fatura),
		  KEY ix_lv_status (status, atualizado_em)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// 26/11/2026: Relatório de priorização (Luana) — estrela (1 = prioridade 1, estrela maior; 2 = prioridade 2,
	// estrela menor; 0 = irrelevante) e data prevista digitada por processo.
	createTableIfNotExists(db, "FT_RELATORIO_PRIORIZACAO", `
		CREATE TABLE IF NOT EXISTS FT_RELATORIO_PRIORIZACAO (
		  id_processo    INT          NOT NULL,
		  estrela        TINYINT      NOT NULL DEFAULT 0,
		  data_manual    DATE         NULL,
		  atualizado_por INT          NULL,
		  atualizado_em  DATETIME     NOT NULL,
		  PRIMARY KEY (id_processo)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// 26/11/2026: comprovante de depósito da distribuidora ao cliente, com a fonte (email, whatsapp, manual).
	createTableIfNotExists(db, "FT_PROCESSO_COMPROVANTE", `
		CREATE TABLE IF NOT EXISTS FT_PROCESSO_COMPROVANTE (
		  id               INT          AUTO_INCREMENT PRIMARY KEY,
		  id_processo      INT          NOT NULL,
		  data_comprovante DATE         NOT NULL,
		  fonte            VARCHAR(16)  NOT NULL,
		  referencia       VARCHAR(255) NULL,
		  id_usuario       INT          NULL,
		  criado_em        DATETIME     NOT NULL,
		  KEY idx_comprovante_processo (id_processo)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
	// 26/11/2026: observação da Luana por processo (motivo de estar ou não na lista)
	addColumnIfMissing(db, "FT_RELATORIO_PRIORIZACAO", "observacao", "VARCHAR(1000) NULL")
	// 09/12/2026: o que a camada OpenAI entendeu de cada frase dos chats (intenção, pedido reescrito, filtros),
	// para achar frase que cai no caminho errado e virar caso de teste (frontend/src/lib/chatRoteamento.test.js).
	// 09/12/2026: tempo de carga das telas medido no navegador (handlers/tempos_telas.go). Log: só INSERT/SELECT.
	createTableIfNotExists(db, "FT_TEMPOS_TELAS", `
		CREATE TABLE IF NOT EXISTS FT_TEMPOS_TELAS (
		  id          BIGINT       AUTO_INCREMENT PRIMARY KEY,
		  id_usuario  INT          NULL,
		  tela        VARCHAR(60)  NOT NULL,
		  aba         VARCHAR(60)  NOT NULL DEFAULT '',
		  ms          INT          NOT NULL,
		  ok          TINYINT(1)   NOT NULL DEFAULT 1,
		  criado_em   DATETIME     NOT NULL,
		  KEY idx_tempos_telas_criado (criado_em),
		  KEY idx_tempos_telas_tela (tela, aba)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	createTableIfNotExists(db, "FT_CHAT_INTERPRETACOES", `
		CREATE TABLE IF NOT EXISTS FT_CHAT_INTERPRETACOES (
		  id                 INT          AUTO_INCREMENT PRIMARY KEY,
		  id_usuario         INT          NULL,
		  modo               VARCHAR(16)  NOT NULL,
		  mensagem           VARCHAR(2000) NOT NULL,
		  ok                 TINYINT(1)   NOT NULL,
		  intencao           VARCHAR(32)  NULL,
		  pedido_reescrito   VARCHAR(2000) NULL,
		  filtros_json       VARCHAR(2000) NULL,
		  precisa_esclarecer TINYINT(1)   NULL,
		  erro               VARCHAR(500) NULL,
		  duracao_ms         INT          NULL,
		  criado_em          DATETIME     NOT NULL,
		  KEY idx_chat_interp_criado (criado_em),
		  KEY idx_chat_interp_intencao (intencao)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// 11/12/2026: dois status de monitoramento da Conciliação (FP03) — a espera pelo ressarcimento
	// efetivo DEPOIS do deferimento, nas duas formas de devolução: depósito bancário e compensação/
	// crédito em fatura. São irmãos de "Aguardando retorno" (id 3), mas ficam FORA de Prazos/Cobrança
	// (essas usam só id_status=3). Aditivo e idempotente (ids fixos, como os demais status).
	if _, err := db.Exec(`
		INSERT INTO DM_STATUS_PROCESSO (id_status, nome) VALUES
		  (8, 'Aguardando depósito bancário'),
		  (9, 'Aguardando compensação em fatura')
		ON DUPLICATE KEY UPDATE nome = VALUES(nome)`); err != nil {
		log.Printf("[migrate-aditivo] aviso: seed status 8/9: %v", err)
	}

	// Data de energização lida do documento de conexão (CUSD/CCER) da usina — entra na linha do
	// tempo do dossiê. Preenchida só quando o contrato traz o campo (raro); fonte = documento (16/12/2026).
	addColumnIfMissing(db, "DM_USINAS", "data_energizacao", "DATE")

	// Leitura dos anexos da usina (29/12/2026): do que o arquivo trata (indice), o resumo e as
	// datas/prazos achados nele, cada um com a página de origem (dados_lidos, JSON).
	addColumnIfMissing(db, "DM_USINAS_DOCUMENTOS", "indice", "VARCHAR(120)")
	addColumnIfMissing(db, "DM_USINAS_DOCUMENTOS", "resumo", "TEXT")
	addColumnIfMissing(db, "DM_USINAS_DOCUMENTOS", "dados_lidos", "JSON")
	addColumnIfMissing(db, "DM_USINAS_DOCUMENTOS", "lido_em", "DATETIME")

	// Prazos de conexão por usina (30/12/2026): início, limite e o que falta provar, com o documento de
	// origem. data_conclusao só recebe data provada em documento da distribuidora.
	createTableIfNotExists(db, "DM_USINAS_PRAZOS", `
		CREATE TABLE IF NOT EXISTS DM_USINAS_PRAZOS (
		  id                    INT          AUTO_INCREMENT PRIMARY KEY,
		  id_usina              INT          NOT NULL,
		  caso                  VARCHAR(120) NOT NULL,
		  etapa                 VARCHAR(30)  NOT NULL COMMENT 'obra | conexao_prevista | orcamento | parecer',
		  situacao              VARCHAR(80)  NOT NULL,
		  prazo_texto           VARCHAR(120) NOT NULL,
		  prazo_dias            INT          NULL,
		  data_inicio           DATE         NULL,
		  inicio_evento         VARCHAR(80)  NULL,
		  data_limite           DATE         NULL,
		  data_obra_cadastro    DATE         NULL COMMENT 'cadastro da plataforma: pista, nao prova',
		  data_primeira_leitura DATE         NULL,
		  data_conclusao        DATE         NULL COMMENT 'so com documento da distribuidora',
		  observacao            TEXT         NULL,
		  falta_provar          TEXT         NULL,
		  documento             VARCHAR(400) NOT NULL,
		  id_documento          INT          NULL COMMENT 'DM_USINAS_DOCUMENTOS.id',
		  criado_em             DATETIME     NOT NULL,
		  UNIQUE KEY uk_usina_etapa_inicio (id_usina, etapa, data_inicio)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)

	// ↑ Próximas mudanças ADITIVAS entram acima desta linha.
	log.Println("[migrate-aditivo] concluído")
	return nil
}

// indexExists diz se um índice nomeado já existe na tabela (schema atual).
// Em caso de erro ao checar, retorna true (não tenta recriar).
func indexExists(db *sql.DB, table, index string) bool {
	var n int
	if err := db.QueryRow(`
		SELECT COUNT(1)
		FROM INFORMATION_SCHEMA.STATISTICS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = ?
		  AND INDEX_NAME = ?`, table, index).Scan(&n); err != nil {
		log.Printf("[migrate-aditivo] aviso: checar índice %s.%s: %v", table, index, err)
		return true
	}
	return n > 0
}

// addColumnIfMissing adiciona uma coluna NULL se ela ainda não existir.
// (reusa columnExists, definido em snapshot.go)
func addColumnIfMissing(db *sql.DB, table, col, colType string) {
	if columnExists(db, table, col) {
		return
	}
	log.Printf("[migrate-aditivo] ADD COLUMN %s.%s %s", table, col, colType)
	if _, err := db.Exec(fmt.Sprintf("ALTER TABLE `%s` ADD COLUMN `%s` %s NULL", table, col, colType)); err != nil {
		log.Printf("[migrate-aditivo] aviso: falha ao adicionar %s.%s: %v", table, col, err)
	}
}

// createTableIfNotExists executa um CREATE TABLE IF NOT EXISTS (idempotente).
func createTableIfNotExists(db *sql.DB, name, ddl string) {
	if _, err := db.Exec(ddl); err != nil {
		log.Printf("[migrate-aditivo] aviso: falha ao criar %s: %v", name, err)
	}
}

// createIndexIfMissing cria um índice só se ele ainda não existir.
func createIndexIfMissing(db *sql.DB, table, index, ddl string) {
	if indexExists(db, table, index) {
		return
	}
	log.Printf("[migrate-aditivo] CREATE INDEX %s ON %s", index, table)
	if _, err := db.Exec(ddl); err != nil {
		log.Printf("[migrate-aditivo] aviso: índice %s não criado: %v", index, err)
	}
}
