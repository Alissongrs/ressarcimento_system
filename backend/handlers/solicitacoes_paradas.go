package handlers

import (
	"net/http"

	"ressarcimento-backend/services"

	"github.com/gin-gonic/gin"
)

// ListarSolicitacoesParadas — GET /api/v1/solicitacoes/paradas (só o aprovador): pedidos do chat parados há
// mais de 24h, com erro ou reprovados pelo solicitante nos últimos 30 dias (tela Tarefas do sistema).
func ListarSolicitacoesParadas(c *gin.Context) {
	db := solicDB(c)
	if db == nil {
		return
	}
	if !ehAprovador(c) {
		c.JSON(http.StatusForbidden, gin.H{"error": "apenas o aprovador vê os pedidos parados"})
		return
	}
	lista, err := services.ListarSolicitacoesParadas(c.Request.Context(), db)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "não foi possível listar os pedidos parados"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"total": len(lista), "resumo": services.ResumoParadas(lista), "itens": lista})
}
