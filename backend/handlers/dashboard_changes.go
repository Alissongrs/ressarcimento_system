package handlers

import (
	"net/http"
	"ressarcimento-backend/leituras"
	"time"

	"ressarcimento-backend/database"

	"github.com/gin-gonic/gin"
)

type changeDTO struct {
	IDHistorico    int64     `json:"id_historico"`
	ProcessoID     int64     `json:"id_processo"`
	UsuarioID      int64     `json:"id_usuario"`
	UsuarioNome    string    `json:"usuario_nome"`
	StatusAnterior string    `json:"status_anterior"`
	StatusNovo     string    `json:"status_novo"`
	EtapaAnterior  string    `json:"etapa_anterior"`
	EtapaNova      string    `json:"etapa_nova"`
	SubEtapa       string    `json:"sub_etapa"`
	Tipo           string    `json:"tipo_movimentacao"`
	Quando         time.Time `json:"data_movimentacao"`
	Comentario     string    `json:"comentario"`
}

// MovimentacoesUltimas24h retorna as movimentaÃ§ões das últimas 24h.
// Em ambiente de desenvolvimento, se a consulta falhar (ex.: tabela ausente), retorna lista vazia.
// MovimentacoesUltimas24h godoc
// @Summary      MovimentaÃ§ões das últimas 24h
// @Tags         Dashboard
// @Produce      json
// @Success      200  {array}   map[string]any
// @Failure      500  {object}  map[string]any
// @Router       /api/v1/dashboard/changes-24h [get]
func MovimentacoesUltimas24h(c *gin.Context) {
	rows, err := queryGorm(database.GormDB_App, `
        SELECT
          h.id_historico,
          h.id_processo,
          h.id_usuario_gestor,
          COALESCE(u.nome_usuario, '') AS usuario_nome,
          COALESCE((SELECT nome FROM DM_STATUS_PROCESSO WHERE id_status = h.id_status_anterior), ''),
          COALESCE((SELECT nome FROM DM_STATUS_PROCESSO WHERE id_status = h.id_status_novo), ''),
          COALESCE((SELECT nome FROM DM_ETAPAS WHERE id_etapa = h.id_etapa_anterior), ''),
          COALESCE((SELECT nome FROM DM_ETAPAS WHERE id_etapa = h.id_etapa_nova), ''),
          COALESCE((SELECT nome FROM DM_STATUS_PROCESSO WHERE id_status = h.id_status_novo), ''),
          COALESCE(h.tipo_movimentacao, ''),
          h.data_movimentacao,
          COALESCE(h.comentario, '')
        FROM FT_HISTORICO_MOVIMENTACOES h
        LEFT JOIN DM_USUARIO u ON u.id_usuario = h.id_usuario_gestor
        WHERE h.data_movimentacao >= NOW() - INTERVAL 1 DAY
        ORDER BY h.data_movimentacao DESC, h.id_historico DESC`)
	if err != nil {
		c.JSON(http.StatusOK, []changeDTO{})
		return
	}
	defer rows.Close()

	var out []changeDTO
	for rows.Next() {
		var it changeDTO
		if err := rows.Scan(
			&it.IDHistorico, &it.ProcessoID, &it.UsuarioID, &it.UsuarioNome,
			&it.StatusAnterior, &it.StatusNovo, &it.EtapaAnterior, &it.EtapaNova, &it.SubEtapa,
			&it.Tipo, &it.Quando, &it.Comentario,
		); err == nil {
			out = append(out, it)
		}
	}
	if err := rows.Err(); err != nil {
		leituras.Registrar("MovimentacoesUltimas24h", err)
	}
	if out == nil {
		out = []changeDTO{}
	}
	c.JSON(http.StatusOK, out)
}
