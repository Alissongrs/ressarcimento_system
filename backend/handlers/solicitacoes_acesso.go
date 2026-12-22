package handlers

import (
	"database/sql"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Acesso aos pedidos do chat (22/12/2026). As rotas /solicitacoes/:id só exigiam login: trocando o
// número na URL dava para ver, exportar, reverter e até apagar o pedido de outra pessoa.

// PedidoDoUsuario deixa passar só quem fez o pedido :id ou o aprovador.
func PedidoDoUsuario(c *gin.Context) {
	if ehAprovador(c) {
		c.Next()
		return
	}
	db := solicDB(c)
	if db == nil {
		c.Abort()
		return
	}
	var dono sql.NullInt64
	err := db.QueryRowContext(c.Request.Context(), "SELECT id_usuario FROM FT_SOLICITACOES WHERE id=?", c.Param("id")).Scan(&dono)
	if err != nil && err != sql.ErrNoRows {
		c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "não foi possível conferir o pedido"})
		return
	}
	uid, _ := usuarioIA(c)
	// mesma resposta para "não existe" e "não é seu": não revela quais números existem
	if err == sql.ErrNoRows || !donoDoPedido(dono, uid) {
		c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "pedido não encontrado"})
		return
	}
	c.Next()
}

// donoDoPedido: pedido sem dono ou usuário sem id nunca casam.
func donoDoPedido(dono sql.NullInt64, uid int64) bool {
	return dono.Valid && uid > 0 && dono.Int64 == uid
}

// SoAprovador barra quem não é o aprovador designado.
func SoAprovador(c *gin.Context) {
	if !ehAprovador(c) {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "apenas o aprovador pode fazer isso"})
		return
	}
	c.Next()
}
