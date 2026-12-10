package handlers

// Tempo de carga das telas, medido no navegador (09/12/2026). Antes não dava para saber qual aba da
// Auditoria de Faturas estava lenta no sistema real. O navegador manda as medições em lote
// (frontend/src/lib/tempoTela.js); o card "Telas mais lentas" em Tarefas do sistema mostra o resumo.
// Tabela FT_TEMPOS_TELAS (migração aditiva, só INSERT/SELECT).

import (
	"log"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

const (
	temposMaxLote = 50
	temposMaxMs   = 10 * 60 * 1000 // acima de 10 min é aba esquecida aberta, não carga
)

var reNomeTela = regexp.MustCompile(`^[a-z0-9_\-]{1,60}$`)

type medicaoTela struct {
	Tela string `json:"tela"`
	Aba  string `json:"aba"`
	Ms   int    `json:"ms"`
	OK   *bool  `json:"ok"`
}

// medicaoValida limpa e confere uma medição; devolve false para descartar.
func medicaoValida(m *medicaoTela) bool {
	m.Tela = strings.ToLower(strings.TrimSpace(m.Tela))
	m.Aba = strings.ToLower(strings.TrimSpace(m.Aba))
	if !reNomeTela.MatchString(m.Tela) || (m.Aba != "" && !reNomeTela.MatchString(m.Aba)) {
		return false
	}
	return m.Ms >= 0 && m.Ms <= temposMaxMs
}

// RegistrarTemposTelas — POST /api/v1/tempos-telas {medicoes:[{tela, aba, ms, ok}]} (qualquer usuário logado).
func RegistrarTemposTelas(c *gin.Context) {
	db := solicDB(c)
	if db == nil {
		return
	}
	var body struct {
		Medicoes []medicaoTela `json:"medicoes"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "formato inválido"})
		return
	}
	if len(body.Medicoes) > temposMaxLote {
		body.Medicoes = body.Medicoes[:temposMaxLote]
	}
	var idUsuario any
	if v, ok := c.Get("userID"); ok {
		if id, ok2 := v.(int64); ok2 && id > 0 {
			idUsuario = id
		}
	}
	gravadas := 0
	for i := range body.Medicoes {
		m := &body.Medicoes[i]
		if !medicaoValida(m) {
			continue
		}
		ok := 1
		if m.OK != nil && !*m.OK {
			ok = 0
		}
		if _, err := db.ExecContext(c.Request.Context(),
			`INSERT INTO FT_TEMPOS_TELAS (id_usuario, tela, aba, ms, ok, criado_em) VALUES (?, ?, ?, ?, ?, NOW())`,
			idUsuario, m.Tela, m.Aba, m.Ms, ok); err != nil {
			log.Printf("[tempos-telas] gravar: %v", err)
			break
		}
		gravadas++
	}
	c.JSON(http.StatusOK, gin.H{"gravadas": gravadas})
}

// ResumoTela é o resumo de uma tela/aba no período.
type ResumoTela struct {
	Tela    string `json:"tela"`
	Aba     string `json:"aba"`
	Vezes   int    `json:"vezes"`
	Falhas  int    `json:"falhas"`
	Mediana int    `json:"mediana_ms"`
	P90     int    `json:"p90_ms"`
	Max     int    `json:"max_ms"`
}

// percentil (p entre 0 e 1) de uma lista JÁ ORDENADA; método do vizinho mais próximo.
func percentil(ordenados []int, p float64) int {
	if len(ordenados) == 0 {
		return 0
	}
	i := int(p*float64(len(ordenados)) + 0.5)
	if i < 1 {
		i = 1
	}
	if i > len(ordenados) {
		i = len(ordenados)
	}
	return ordenados[i-1]
}

// resumirTempos agrupa por tela+aba; mais lentas (P90) primeiro.
func resumirTempos(tela, aba []string, ms []int, ok []bool) []ResumoTela {
	type acc struct {
		ms     []int
		falhas int
	}
	grupos := map[[2]string]*acc{}
	for i := range tela {
		k := [2]string{tela[i], aba[i]}
		a := grupos[k]
		if a == nil {
			a = &acc{}
			grupos[k] = a
		}
		a.ms = append(a.ms, ms[i])
		if !ok[i] {
			a.falhas++
		}
	}
	out := make([]ResumoTela, 0, len(grupos))
	for k, a := range grupos {
		sort.Ints(a.ms)
		out = append(out, ResumoTela{Tela: k[0], Aba: k[1], Vezes: len(a.ms), Falhas: a.falhas,
			Mediana: percentil(a.ms, 0.5), P90: percentil(a.ms, 0.9), Max: a.ms[len(a.ms)-1]})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].P90 != out[j].P90 {
			return out[i].P90 > out[j].P90
		}
		return out[i].Tela+out[i].Aba < out[j].Tela+out[j].Aba
	})
	return out
}

// ResumoTemposTelas — GET /api/v1/tempos-telas/resumo?dias=7 (só o aprovador): mediana, P90 e máximo
// por tela/aba no período.
func ResumoTemposTelas(c *gin.Context) {
	db := solicDB(c)
	if db == nil {
		return
	}
	if !ehAprovador(c) {
		c.JSON(http.StatusForbidden, gin.H{"error": "apenas o aprovador vê os tempos das telas"})
		return
	}
	dias, _ := strconv.Atoi(c.DefaultQuery("dias", "7"))
	if dias <= 0 || dias > 90 {
		dias = 7
	}
	rows, err := db.QueryContext(c.Request.Context(),
		`SELECT tela, aba, ms, ok FROM FT_TEMPOS_TELAS WHERE criado_em >= NOW() - INTERVAL ? DAY ORDER BY id DESC LIMIT 200000`, dias)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "não foi possível ler os tempos"})
		return
	}
	defer rows.Close()
	var telas, abas []string
	var mss []int
	var oks []bool
	for rows.Next() {
		var t, a string
		var m int
		var o bool
		if err := rows.Scan(&t, &a, &m, &o); err != nil {
			continue
		}
		telas, abas, mss, oks = append(telas, t), append(abas, a), append(mss, m), append(oks, o)
	}
	if err := rows.Err(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "leitura interrompida"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"dias": dias, "medicoes": len(mss), "telas": resumirTempos(telas, abas, mss, oks)})
}
