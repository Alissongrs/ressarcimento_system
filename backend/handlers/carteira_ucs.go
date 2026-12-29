package handlers

// carteira_ucs.go — UCs que já estão na CARTEIRA (processo ou requisição criada), para a Auditoria de Faturas
// (03/12/2026). As abas da auditoria são de OPORTUNIDADE: o apontamento cuja unidade + mês de referência já
// tem processo/requisição deixa de ser oportunidade — a tela mostra o nº do processo na linha e tira o valor
// do total lá em cima.
//
//   GET /api/v1/carteira/ucs  → { gerado_em, itens: [{ucs, id_processo, codigo, tipo, status, cliente,
//                                  concessionaria, estimado, meses:["AAAA-MM",...]}] }
//
// ucs = dígitos da UC do processo, da uc_atual (número novo) e da UC da requisição. meses = período da
// irregularidade (normalizado) + meses das faturas anexadas (FT_REQUISICOES_FATURAS). Cache de 5 min.

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"ressarcimento-backend/leituras"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"ressarcimento-backend/database"
	"ressarcimento-backend/periodosnorm"
)

type carteiraItem struct {
	UCs            []string `json:"ucs"`
	IDProcesso     int64    `json:"id_processo"`
	Codigo         string   `json:"codigo"`
	Tipo           string   `json:"tipo"` // processo | requisicao
	Status         string   `json:"status,omitempty"`
	Rejeitado      bool     `json:"rejeitado"` // requisição rejeitada, processo indeferido ou cancelado
	Cliente        string   `json:"cliente,omitempty"`
	Concessionaria string   `json:"concessionaria,omitempty"`
	Estimado       float64  `json:"estimado"`
	Meses          []string `json:"meses"`
}

var carteiraCache struct {
	sync.Mutex
	em    time.Time
	itens []carteiraItem
}

// mesesDoPeriodo: periodos_irregularidade (qualquer formato) → ["AAAA-MM", ...]
func mesesDoPeriodo(s string) []string {
	var arr []map[string]interface{}
	if json.Unmarshal([]byte(periodosnorm.Normalizar(s)), &arr) != nil {
		return nil
	}
	out := []string{}
	for _, o := range arr {
		a, okA := o["ano"].(float64)
		m, okM := o["mes"].(float64)
		if okA && okM && a > 1900 && m >= 1 && m <= 12 {
			out = append(out, time.Date(int(a), time.Month(int(m)), 1, 0, 0, 0, 0, time.UTC).Format("2006-01"))
		}
	}
	return out
}

func carregarCarteira() ([]carteiraItem, error) {
	sqlDB, err := database.GormDB_App.DB()
	if err != nil {
		return nil, err
	}
	// processos + requisições (FT_PROCESSOS.id_processo = FT_REQUISICOES.id_requisicao). Status: do processo
	// (DM_STATUS_PROCESSO + deferido/indeferido) ou da requisição (DM_STATUS_REQUISICAO). Rejeitados também vêm,
	// marcados — a tela mostra que foi rejeitado; requisição rejeitada não conta como carteira.
	rows, err := sqlDB.Query(`
		SELECT r.id_requisicao, COALESCE(p.id_processo,0), COALESCE(p.codigo_publico,''),
		       COALESCE(p.uc,''), COALESCE(p.uc_atual,''), COALESCE(r.uc,''),
		       COALESCE(NULLIF(p.cliente,''), r.cliente, ''), COALESCE(NULLIF(p.concessionaria,''), r.concessionaria, ''),
		       COALESCE(p.ressarcimento_estimado, r.ressarcimento_estimado, 0),
		       COALESCE(NULLIF(p.periodos_irregularidade,''), r.periodos_irregularidade, ''),
		       IF(p.id_processo IS NULL, COALESCE(s.nome,''), CONCAT_WS(' · ', sp.nome, ap.nome)),
		       IF(p.id_processo IS NULL, COALESCE(s.nome,'') LIKE '%ejeit%' OR COALESCE(s.nome,'') LIKE '%ancel%',
		          COALESCE(ap.nome,'') LIKE 'Indeferid%' OR COALESCE(sp.nome,'') LIKE 'Cancel%')
		  FROM FT_REQUISICOES r
		  LEFT JOIN FT_PROCESSOS p ON p.id_processo = r.id_requisicao
		  LEFT JOIN DM_STATUS_REQUISICAO s ON s.id_status = r.id_status
		  LEFT JOIN DM_STATUS_PROCESSO sp ON sp.id_status = p.id_status_atual
		  LEFT JOIN DM_STATUS_APROVACAO ap ON ap.id_aprovacao = p.id_aprovacao_atual
		UNION ALL
		SELECT p.id_processo, p.id_processo, COALESCE(p.codigo_publico,''), COALESCE(p.uc,''), COALESCE(p.uc_atual,''), '',
		       COALESCE(p.cliente,''), COALESCE(p.concessionaria,''), COALESCE(p.ressarcimento_estimado,0),
		       COALESCE(p.periodos_irregularidade,''), CONCAT_WS(' · ', sp.nome, ap.nome),
		       COALESCE(ap.nome,'') LIKE 'Indeferid%' OR COALESCE(sp.nome,'') LIKE 'Cancel%'
		  FROM FT_PROCESSOS p
		  LEFT JOIN DM_STATUS_PROCESSO sp ON sp.id_status = p.id_status_atual
		  LEFT JOIN DM_STATUS_APROVACAO ap ON ap.id_aprovacao = p.id_aprovacao_atual
		 WHERE NOT EXISTS (SELECT 1 FROM FT_REQUISICOES r WHERE r.id_requisicao = p.id_processo)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	porID := map[int64]*carteiraItem{}
	ordem := []int64{}
	for rows.Next() {
		var idReq, idProc int64
		var cod, uc1, uc2, uc3, cli, conc, per, st string
		var est sql.NullFloat64
		var rej sql.NullBool
		if rows.Scan(&idReq, &idProc, &cod, &uc1, &uc2, &uc3, &cli, &conc, &est, &per, &st, &rej) != nil {
			continue
		}
		it := &carteiraItem{IDProcesso: idReq, Codigo: cod, Tipo: "requisicao", Status: st, Rejeitado: rej.Bool, Cliente: strings.TrimSpace(cli),
			Concessionaria: strings.TrimSpace(conc), Estimado: est.Float64, Meses: mesesDoPeriodo(per)}
		if idProc > 0 {
			it.Tipo = "processo"
		}
		if it.Codigo == "" {
			it.Codigo = fmt.Sprintf("Req. #%d", idReq)
		}
		vistos := map[string]bool{}
		for _, u := range []string{uc1, uc2, uc3} {
			if d := strings.TrimLeft(somenteDigitos(u), "0"); len(d) >= 4 && !vistos[d] {
				vistos[d] = true
				it.UCs = append(it.UCs, d)
			}
		}
		if len(it.UCs) == 0 {
			continue
		}
		porID[idReq] = it
		ordem = append(ordem, idReq)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// meses das faturas anexadas ao processo/requisição
	if fr, e := sqlDB.Query(`SELECT id_processo, DATE_FORMAT(mes_ref,'%Y-%m') FROM FT_REQUISICOES_FATURAS WHERE mes_ref IS NOT NULL`); e == nil {
		defer fr.Close()
		for fr.Next() {
			var id int64
			var m sql.NullString
			if fr.Scan(&id, &m) == nil && m.Valid {
				if it := porID[id]; it != nil {
					it.Meses = append(it.Meses, m.String)
				}
			}
		}
		if err := fr.Err(); err != nil {
			leituras.Registrar("carregarCarteira", err)
		}
	}
	out := make([]carteiraItem, 0, len(ordem))
	for _, id := range ordem {
		it := porID[id]
		set := map[string]bool{}
		ms := []string{}
		for _, m := range it.Meses {
			if !set[m] {
				set[m] = true
				ms = append(ms, m)
			}
		}
		sort.Strings(ms)
		it.Meses = ms
		out = append(out, *it)
	}
	return out, nil
}

// limparCacheCarteira — requisição criada: a próxima leitura já a inclui (senão o apontamento voltava à lista por até 5 min)
func limparCacheCarteira() {
	carteiraCache.Lock()
	carteiraCache.itens = nil
	carteiraCache.Unlock()
}

// GetCarteiraUCs — GET /api/v1/carteira/ucs[?refresh=1]
func GetCarteiraUCs(c *gin.Context) {
	if database.GormDB_App == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "banco indisponível"})
		return
	}
	carteiraCache.Lock()
	defer carteiraCache.Unlock()
	if carteiraCache.itens == nil || time.Since(carteiraCache.em) > 5*time.Minute || c.Query("refresh") == "1" {
		itens, err := carregarCarteira()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		carteiraCache.itens, carteiraCache.em = itens, time.Now()
	}
	c.JSON(http.StatusOK, gin.H{"gerado_em": carteiraCache.em.Format("02/01/2006 15:04"), "itens": carteiraCache.itens})
}
