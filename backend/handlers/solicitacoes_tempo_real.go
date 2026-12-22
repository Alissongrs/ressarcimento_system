package handlers

// Pedidos do chat em tempo real (22/12/2026):
//   - relatório/fatura da lista pronta roda assim que entra, sem esperar o cron de 1 minuto;
//   - GET /solicitacoes/stream avisa o navegador quando um pedido da pessoa muda, no lugar das
//     consultas de 6 s (Assistente) e 25 s (chat da equipe).

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"ressarcimento-backend/leituras"
	"ressarcimento-backend/procedit"
)

// no máximo 3 relatórios ao mesmo tempo; o resto espera a vez aqui (ou é pego pelo cron)
var vagasRelatorio = make(chan struct{}, 3)

func executarRelatorioJa(db *sql.DB, id int64, a *procedit.Acao) {
	if a == nil || a.Op != "relatorio" {
		return
	}
	go func() {
		vagasRelatorio <- struct{}{}
		defer func() { <-vagasRelatorio }()
		if _, err := procedit.ExecutarRelatorio(db, id, a); err != nil {
			log.Printf("[solicitacoes] #%d execução imediata: %v (o cron tenta de novo)", id, err)
		}
	}()
}

// enfileirarRelatorio grava a ação pronta no pedido e já manda executar. Devolve o novo status.
func enfileirarRelatorio(c *gin.Context, db *sql.DB, id string, a *procedit.Acao) string {
	marcarPerfilRelatorio(c, a)
	b, err := json.Marshal(a)
	if err != nil {
		return "revisao"
	}
	r, err := db.Exec(`UPDATE FT_SOLICITACOES SET acao_json=?, status='aprovado', resultado=NULL, executado_em=NULL,
		aprovado_por='automático (consulta)', aprovado_em=NOW() WHERE id=? AND status<>?`, string(b), id, procedit.StatusExecutando)
	if err != nil {
		log.Printf("[solicitacoes] #%s enfileirar: %v", id, err)
		return "revisao"
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return procedit.StatusExecutando
	}
	if n, err := strconv.ParseInt(id, 10, 64); err == nil {
		executarRelatorioJa(db, n, a)
	}
	return "aprovado"
}

var reRotuloCorrecao = regexp.MustCompile(`(?m)^\[Corre[cç][aã]o de [^\]]*\]:\s*`)

// textoDoPedido tira os rótulos "[Correção de Fulana]:" — o ":" deles não é separador de valor.
func textoDoPedido(msg string) string { return reRotuloCorrecao.ReplaceAllString(msg, "") }

// pedidoEraLeitura olha como o pedido NASCEU: a ação gravada manda; sem ação, o texto original
// (antes da 1ª correção).
func pedidoEraLeitura(msg, acaoJSON string) bool {
	if ix := reRotuloCorrecao.FindStringIndex(msg); ix != nil {
		msg = msg[:ix[0]]
	} else if strings.TrimSpace(acaoJSON) != "" {
		var a procedit.Acao
		if json.Unmarshal([]byte(acaoJSON), &a) == nil {
			return a.Op == "relatorio"
		}
	}
	return procedit.AcaoFaturas(msg) != nil || procedit.EhLeitura(msg, nil)
}

// corrigirLeitura refaz uma consulta com a correção de quem pediu. Se a consulta pronta seria a
// MESMA que a pessoa acabou de rejeitar, não adianta repetir: vai para o worker.
func corrigirLeitura(c *gin.Context, db *sql.DB, id, uname, msg, acaoAntes, nota string) {
	if _, err := db.Exec(`INSERT INTO FT_SOLICITACOES_MSGS (id_solicitacao, autor_nome, mensagem) VALUES (?,?,?)`, id, uname, nota); err != nil {
		log.Printf("[solicitacoes] #%s correção: %v", id, err)
	}
	if _, err := db.Exec(`UPDATE FT_SOLICITACOES
	    SET mensagem = CONCAT(mensagem, '\n\n[Correção de ', ?, ']: ', ?), status='revisao', resultado=NULL,
	        executado_em=NULL, acao_json=NULL, aprovado_por=NULL, aprovado_em=NULL,
	        feedback_solicitante=NULL, feedback_em=NULL
	  WHERE id=?`, uname, nota, id); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	status := "revisao"
	if a := procedit.ReinterpretarLeitura(db, textoDoPedido(msg), nota); a != nil && !mesmaAcao(a, acaoAntes) {
		status = enfileirarRelatorio(c, db, id, a)
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": status})
}

func mesmaAcao(a *procedit.Acao, acaoJSON string) bool {
	var b procedit.Acao
	if json.Unmarshal([]byte(acaoJSON), &b) != nil || a.Op != b.Op || a.Relatorio != b.Relatorio {
		return false
	}
	semPerfil := func(m map[string]string) string {
		n := map[string]string{}
		for k, v := range m {
			if k != "perfil" {
				n[k] = v
			}
		}
		s, _ := json.Marshal(n) // chaves de mapa saem ordenadas
		return string(s)
	}
	return semPerfil(a.Params) == semPerfil(b.Params)
}

// textoDasRespostas junta o pedido com o que a pessoa RESPONDEU, sem as perguntas do sistema (elas
// citam números que não são o pedido).
func textoDasRespostas(msg string) string {
	var out []string
	for _, ln := range strings.Split(msg, "\n") {
		if _, resp, ok := strings.Cut(ln, " → "); ok {
			out = append(out, resp)
		} else if !strings.HasPrefix(ln, "[Resposta do solicitante]") {
			out = append(out, ln)
		}
	}
	return strings.Join(out, "\n")
}

// ---------- aviso ao navegador ----------

// vigiaPedidos: UMA consulta a cada 2 s para o servidor inteiro, e só enquanto houver alguém
// conectado (o worker grava direto no banco, então o backend precisa olhar a tabela).
type vigiaPedidos struct {
	mu      sync.Mutex
	inscr   map[int64]map[chan []byte]bool
	rodando bool
	ler     func() ([]pedidoVisto, error)
	passo   time.Duration
}

type pedidoVisto struct {
	id, usuario int64
	status      string
	executado   string
}

var vigia = &vigiaPedidos{inscr: map[int64]map[chan []byte]bool{}, passo: 2 * time.Second}

func (v *vigiaPedidos) inscrever(uid int64) (chan []byte, func()) {
	ch := make(chan []byte, 16)
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.inscr[uid] == nil {
		v.inscr[uid] = map[chan []byte]bool{}
	}
	v.inscr[uid][ch] = true
	if !v.rodando {
		v.rodando = true
		go v.laco()
	}
	return ch, func() {
		v.mu.Lock()
		defer v.mu.Unlock()
		delete(v.inscr[uid], ch)
		if len(v.inscr[uid]) == 0 {
			delete(v.inscr, uid)
		}
	}
}

func (v *vigiaPedidos) laco() {
	var antes map[int64]pedidoVisto
	for {
		v.mu.Lock()
		if len(v.inscr) == 0 {
			v.rodando = false
			v.mu.Unlock()
			return
		}
		v.mu.Unlock()
		if lista, err := v.ler(); err == nil {
			agora := make(map[int64]pedidoVisto, len(lista))
			for _, p := range lista {
				agora[p.id] = p
				if ant, ja := antes[p.id]; antes != nil && (!ja || ant != p) {
					v.avisar(p)
				}
			}
			antes = agora
		} else {
			leituras.Registrar("vigiaPedidos", err)
		}
		time.Sleep(v.passo)
	}
}

func (v *vigiaPedidos) avisar(p pedidoVisto) {
	msg, _ := json.Marshal(gin.H{"id": p.id, "status": p.status})
	v.mu.Lock()
	defer v.mu.Unlock()
	for ch := range v.inscr[p.usuario] {
		select {
		case ch <- msg:
		default: // navegador lento: ele relê tudo na próxima conexão
		}
	}
}

func lerPedidosRecentes(db *sql.DB) ([]pedidoVisto, error) {
	rows, err := db.Query(`SELECT id, COALESCE(id_usuario,0), status, COALESCE(executado_em,'')
		FROM FT_SOLICITACOES ORDER BY id DESC LIMIT 300`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []pedidoVisto
	for rows.Next() {
		var p pedidoVisto
		if err := rows.Scan(&p.id, &p.usuario, &p.status, &p.executado); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// prepararSSE escreve os cabeçalhos de streaming (sem cache e sem buffer no nginx).
func prepararSSE(c *gin.Context) {
	h := c.Writer.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)
}

func enviarSSE(c *gin.Context, evento string, dados []byte) {
	_, _ = fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", evento, dados)
	c.Writer.Flush()
}

// StreamSolicitacoes — GET /api/v1/solicitacoes/stream
// Evento "pedido" {id, status} sempre que um pedido da própria pessoa muda.
func StreamSolicitacoes(c *gin.Context) {
	sqlDB := solicDB(c)
	if sqlDB == nil {
		return
	}
	uid, _ := usuarioIA(c)
	if uid == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "não autenticado"})
		return
	}
	vigia.mu.Lock()
	if vigia.ler == nil {
		vigia.ler = func() ([]pedidoVisto, error) { return lerPedidosRecentes(sqlDB) }
	}
	vigia.mu.Unlock()
	ch, sair := vigia.inscrever(uid)
	defer sair()

	prepararSSE(c)
	enviarSSE(c, "open", []byte(`{"ok":true}`))
	bate := time.NewTicker(25 * time.Second)
	defer bate.Stop()
	for {
		select {
		case <-c.Request.Context().Done():
			return
		case msg := <-ch:
			enviarSSE(c, "pedido", msg)
		case <-bate.C:
			enviarSSE(c, "ping", []byte("1"))
		}
	}
}
