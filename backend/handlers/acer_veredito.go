package handlers

// Loop de precisão (item 1): a conferência marca cada apontamento da Acer como confirmado/falso + motivo raiz.
// O veredito é gravado em FATURA_ACER_DADOS_EXTRAIDOS.apontamento_veredito_json (JSON chaveado pelo código da
// regra), um veredito por regra — uma fatura pode ter vários apontamentos (F41 e F51, p.ex.). Vira dado, em vez
// de virar um if hardcoded no motor. Depois o painel por regra (item 6) lê daqui.

import (
	"encoding/json"
	"net/http"
	"regexp"
	"time"

	"github.com/gin-gonic/gin"
)

var (
	reVeredCodigo   = regexp.MustCompile(`^F[0-9]{2}$`)
	reVeredID       = regexp.MustCompile(`^[0-9]+$`)
	motivosVeredito = map[string]bool{"extracao": true, "regra": true, "dado_faltando": true, "legitimo_em_tratativa": true}
)

type acerVeredBody struct {
	ID       string `json:"id"`
	Codigo   string `json:"codigo"`
	Veredito string `json:"veredito"` // confirmado | falso | "" (desfaz)
	Motivo   string `json:"motivo"`   // extracao | regra | dado_faltando | legitimo_em_tratativa
}

// PutAcerVeredito — PUT /api/v1/acer/veredito
// Grava (ou, com veredito vazio, remove) o veredito de UM apontamento (regra) de UMA fatura Acer.
func PutAcerVeredito(c *gin.Context) {
	var b acerVeredBody
	if err := c.ShouldBindJSON(&b); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "corpo inválido"})
		return
	}
	if !reVeredID.MatchString(b.ID) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id inválido"})
		return
	}
	if !reVeredCodigo.MatchString(b.Codigo) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "código de regra inválido"})
		return
	}
	db, err := usinasDB()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "banco indisponível"})
		return
	}
	_, uname := usuarioIA(c)

	// veredito vazio = desfazer (remove só a chave desta regra)
	if b.Veredito == "" {
		res, err := db.Exec(`UPDATE `+acerTabela+`
			SET apontamento_veredito_json = JSON_REMOVE(apontamento_veredito_json, CONCAT('$.', ?))
			WHERE id = ? AND apontamento_veredito_json IS NOT NULL`, b.Codigo, b.ID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		n, _ := res.RowsAffected()
		c.JSON(http.StatusOK, gin.H{"ok": true, "removido": n})
		return
	}

	if b.Veredito != "confirmado" && b.Veredito != "falso" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "veredito deve ser confirmado ou falso"})
		return
	}
	if b.Motivo != "" && !motivosVeredito[b.Motivo] {
		c.JSON(http.StatusBadRequest, gin.H{"error": "motivo inválido"})
		return
	}

	em := time.Now().Format("2006-01-02 15:04:05")
	val, _ := json.Marshal(map[string]string{
		"veredito": b.Veredito,
		"motivo":   b.Motivo,
		"por":      uname,
		"em":       em,
	})
	// o carimbo "em" muda a cada chamada, então a linha sempre muda quando existe: RowsAffected=0 ⇒ fatura inexistente
	res, err := db.Exec(`UPDATE `+acerTabela+`
		SET apontamento_veredito_json = JSON_SET(COALESCE(apontamento_veredito_json, JSON_OBJECT()), CONCAT('$.', ?), CAST(? AS JSON))
		WHERE id = ?`, b.Codigo, string(val), b.ID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "fatura não encontrada"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": b.ID, "codigo": b.Codigo, "veredito": b.Veredito, "motivo": b.Motivo, "por": uname, "em": em})
}
