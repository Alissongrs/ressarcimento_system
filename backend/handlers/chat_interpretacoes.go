package handlers

// Registro do que a camada OpenAI entendeu de cada frase dos chats (09/12/2026). Serve para achar frase que
// caiu no caminho errado — como o Excel de 2 linhas e o "isso em excel" do pedido #84 de 08/12 — e virar
// caso de teste em frontend/src/lib/chatRoteamento.test.js. Tabela FT_CHAT_INTERPRETACOES (migração aditiva).

import (
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"time"

	"ressarcimento-backend/database"

	"github.com/gin-gonic/gin"
)

func cortarInterp(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// registrarInterpretacao grava a interpretação (ou a falha) sem atrapalhar o chat: erro aqui só vai para o log.
func registrarInterpretacao(c *gin.Context, modo, mensagem string, it *ChatInterpretacao, errIA error, dur time.Duration) {
	if database.GormDB_App == nil {
		return
	}
	db, err := database.GormDB_App.DB()
	if err != nil || db == nil {
		return
	}
	var idUsuario any
	if v, ok := c.Get("userID"); ok {
		if id, ok2 := v.(int64); ok2 && id > 0 {
			idUsuario = id
		}
	}
	if modo != "equipe" {
		modo = "assistente"
	}
	var (
		ok                                 = 0
		intencao, pedido, filtros, erroTxt any
		esclarecer                         any
	)
	if errIA != nil {
		erroTxt = cortarInterp(errIA.Error(), 500)
	} else if it != nil {
		ok = 1
		intencao = it.Intencao
		pedido = cortarInterp(it.PedidoReescrito, 2000)
		if b, e := json.Marshal(it.Filtros); e == nil {
			filtros = cortarInterp(string(b), 2000)
		}
		esclarecer = it.PrecisaEsclarecer
	}
	if _, err := db.ExecContext(c.Request.Context(), `INSERT INTO FT_CHAT_INTERPRETACOES
		(id_usuario, modo, mensagem, ok, intencao, pedido_reescrito, filtros_json, precisa_esclarecer, erro, duracao_ms, criado_em)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
		idUsuario, modo, cortarInterp(mensagem, 2000), ok, intencao, pedido, filtros, esclarecer, erroTxt, dur.Milliseconds()); err != nil {
		log.Printf("[chat-interpretar] registrar: %v", err)
	}
}

// ListarInterpretacoesChat — GET /api/v1/chat/interpretacoes?limite=200&intencao=&modo= (só o aprovador):
// últimas interpretações, mais novas primeiro, com quem pediu.
func ListarInterpretacoesChat(c *gin.Context) {
	db := solicDB(c)
	if db == nil {
		return
	}
	if !ehAprovador(c) {
		c.JSON(http.StatusForbidden, gin.H{"error": "apenas o aprovador vê as interpretações do chat"})
		return
	}
	limite, _ := strconv.Atoi(c.DefaultQuery("limite", "200"))
	if limite <= 0 || limite > 1000 {
		limite = 200
	}
	q := `SELECT i.id, COALESCE(u.nome_usuario, ''), i.modo, i.mensagem, i.ok, COALESCE(i.intencao, ''),
	             COALESCE(i.pedido_reescrito, ''), COALESCE(i.filtros_json, ''), COALESCE(i.precisa_esclarecer, 0),
	             COALESCE(i.erro, ''), COALESCE(i.duracao_ms, 0), i.criado_em
	        FROM FT_CHAT_INTERPRETACOES i
	        LEFT JOIN DM_USUARIO u ON u.id_usuario = i.id_usuario
	       WHERE 1 = 1`
	args := []any{}
	if v := c.Query("intencao"); v != "" {
		q += " AND i.intencao = ?"
		args = append(args, v)
	}
	if v := c.Query("modo"); v != "" {
		q += " AND i.modo = ?"
		args = append(args, v)
	}
	q += " ORDER BY i.id DESC LIMIT ?"
	args = append(args, limite)
	rows, err := db.QueryContext(c.Request.Context(), q, args...)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "não foi possível listar as interpretações"})
		return
	}
	defer rows.Close()
	type item struct {
		ID         int64     `json:"id"`
		Usuario    string    `json:"usuario"`
		Modo       string    `json:"modo"`
		Mensagem   string    `json:"mensagem"`
		OK         bool      `json:"ok"`
		Intencao   string    `json:"intencao"`
		Pedido     string    `json:"pedido_reescrito"`
		Filtros    string    `json:"filtros_json"`
		Esclarecer bool      `json:"precisa_esclarecer"`
		Erro       string    `json:"erro"`
		DuracaoMs  int64     `json:"duracao_ms"`
		CriadoEm   time.Time `json:"criado_em"`
	}
	out := []item{}
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.ID, &it.Usuario, &it.Modo, &it.Mensagem, &it.OK, &it.Intencao, &it.Pedido,
			&it.Filtros, &it.Esclarecer, &it.Erro, &it.DuracaoMs, &it.CriadoEm); err != nil {
			continue
		}
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "leitura interrompida"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"total": len(out), "itens": out})
}
