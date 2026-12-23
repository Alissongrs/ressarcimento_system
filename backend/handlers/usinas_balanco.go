package handlers

// Balanço de créditos da usina, mês a mês (23/12/2026): energia injetada × compensada na própria UC × enviada às
// beneficiárias × saldo impresso. Somente leitura.
//
//	GET /api/v1/usinas/balanco?chave=<uc_chave>
//
// O portal (FT_USINAS_ACESSO_LANCAMENTOS) chama de "energia gerada" a soma ponta + fora ponta da injetada: não é
// medição independente. Por isso ele só preenche o mês em que a fatura não trouxe a injetada.
// "Saída não impressa" = saldo anterior + injetada − compensada − enviada − expirada − saldo do mês. Quase sempre é
// o rateio às beneficiárias, que muitas distribuidoras não imprimem na conta da geradora: é informação, não erro.

import (
	"database/sql"
	"fmt"
	"math"
	"net/http"
	"sort"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"ressarcimento-backend/leituras"
)

// AvisoBalanco — fato que merece conferência no mês
type AvisoBalanco struct {
	Tipo  string  `json:"tipo"` // salto_saldo | saldo_parado | credito_expirado
	Texto string  `json:"texto"`
	KWh   float64 `json:"kwh"`
}

// MesBalanco — uma fatura no balanço. Ponteiro nulo = a fatura não traz o número (diferente de zero).
type MesBalanco struct {
	Mes           string         `json:"mes_referencia"`
	IDFatura      string         `json:"id_fatura"`
	Injetada      *float64       `json:"injetada"`
	FonteInjetada string         `json:"fonte_injetada,omitempty"` // fatura | portal
	Compensada    *float64       `json:"compensada"`
	Enviada       *float64       `json:"enviada"`
	Expirada      *float64       `json:"expirada"`
	SaldoAnterior *float64       `json:"saldo_anterior"` // o impresso nesta fatura
	Saldo         *float64       `json:"saldo"`
	NaoImpressa   *float64       `json:"saida_nao_impressa"`
	Avisos        []AvisoBalanco `json:"avisos"`
}

const mesesSaldoParado = 3

func tolKWh(v float64) float64 { return math.Max(1, 0.002*math.Abs(v)) }

func ptrSe(v float64, ok bool) *float64 {
	if !ok {
		return nil
	}
	v = rnd2(v)
	return &v
}

// calcularBalanco — faturas de UMA usina → balanço em ordem de mês. rateio e portal: kWh por id_fatura.
func calcularBalanco(lst []*uFat, rateio, portal map[string]float64) []MesBalanco {
	sort.SliceStable(lst, func(i, j int) bool { return lst[i].mes < lst[j].mes })
	out := make([]MesBalanco, 0, len(lst))
	parado := 1 // faturas seguidas com o mesmo saldo, contando a atual
	for _, f := range lst {
		m := MesBalanco{Mes: f.mes, IDFatura: f.id, Avisos: []AvisoBalanco{}}
		if v, ok := somaGD(f, "injetada"); ok {
			m.Injetada, m.FonteInjetada = ptrSe(math.Abs(v), true), "fatura"
		} else if f.injImpr.Valid {
			m.Injetada, m.FonteInjetada = ptrSe(math.Abs(f.injImpr.Float64), true), "fatura"
		} else if v, ok := portal[f.id]; ok {
			m.Injetada, m.FonteInjetada = ptrSe(v, true), "portal"
		}
		comp, okC := somaGD(f, "compensada")
		if ci, _ := compensadoItens(f); ci > comp {
			comp, okC = ci, true
		}
		m.Compensada = ptrSe(comp, okC)
		if v, ok := somaGD(f, "transferida"); ok {
			m.Enviada = ptrSe(v, true)
		} else if v, ok := rateio[f.id]; ok {
			m.Enviada = ptrSe(v, true)
		}
		m.Expirada = ptrSe(somaGD(f, "expirado"))
		m.SaldoAnterior = ptrSe(somaGD(f, "saldo_anterior"))
		m.Saldo = ptrSe(somaGD(f, "saldo_atual"))

		if m.Expirada != nil && *m.Expirada >= 1 {
			m.Avisos = append(m.Avisos, AvisoBalanco{"credito_expirado",
				fmt.Sprintf("%s kWh de crédito expiraram neste mês", kwhBR(*m.Expirada)), *m.Expirada})
		}
		var ant *MesBalanco
		if n := len(out); n > 0 && mesesEntre(out[n-1].Mes, f.mes) == 1 {
			ant = &out[n-1]
		}
		abre := m.SaldoAnterior
		if abre == nil && ant != nil {
			abre = ant.Saldo
		}
		// "saldo anterior" negativo não é saldo (Celesc imprime ali o movimento do mês; Enel, saldo devedor):
		// não dá para comparar com o fechamento anterior nem abrir a conta do mês com ele
		if abre != nil && *abre < 0 {
			abre = nil
		}
		if ant != nil && ant.Saldo != nil && *ant.Saldo >= 0 && m.SaldoAnterior != nil && *m.SaldoAnterior >= 0 {
			if d := *ant.Saldo - *m.SaldoAnterior; math.Abs(d) > tolKWh(*ant.Saldo) {
				rot := "a menos"
				if d < 0 {
					rot = "a mais"
				}
				m.Avisos = append(m.Avisos, AvisoBalanco{"salto_saldo",
					fmt.Sprintf("a fatura anterior fechou com %s kWh de saldo e esta abre com %s: %s kWh %s",
						kwhBR(*ant.Saldo), kwhBR(*m.SaldoAnterior), kwhBR(math.Abs(d)), rot), rnd2(d)})
			}
		}
		if abre != nil && m.Saldo != nil && m.Injetada != nil {
			val := func(p *float64) float64 {
				if p == nil {
					return 0
				}
				return *p
			}
			d := *abre + *m.Injetada - val(m.Compensada) - val(m.Enviada) - val(m.Expirada) - *m.Saldo
			if math.Abs(d) <= tolKWh(math.Max(math.Abs(*abre), *m.Injetada)) {
				d = 0
			}
			m.NaoImpressa = ptrSe(d, true)
		}
		// saldo parado: o mesmo saldo (> 0) em 3 ou mais faturas seguidas — o crédito existe e ninguém usa
		if ant != nil && ant.Saldo != nil && m.Saldo != nil && *m.Saldo >= 1 && math.Abs(*m.Saldo-*ant.Saldo) < 1 {
			parado++
		} else {
			parado = 1
		}
		if parado >= mesesSaldoParado {
			// só a fatura mais recente da sequência fica com o aviso
			if ant != nil {
				ant.Avisos = semAviso(ant.Avisos, "saldo_parado")
			}
			m.Avisos = append(m.Avisos, AvisoBalanco{"saldo_parado",
				fmt.Sprintf("saldo de %s kWh igual há %d faturas seguidas", kwhBR(*m.Saldo), parado), *m.Saldo})
		}
		out = append(out, m)
	}
	return out
}

func semAviso(l []AvisoBalanco, tipo string) []AvisoBalanco {
	out := []AvisoBalanco{}
	for _, a := range l {
		if a.Tipo != tipo {
			out = append(out, a)
		}
	}
	return out
}

// tiposDeAviso — os tipos de aviso que a usina tem em algum mês, sem repetir
func tiposDeAviso(l []MesBalanco) []string {
	out := []string{}
	for _, m := range l {
		for _, a := range m.Avisos {
			if !contem(out, a.Tipo) {
				out = append(out, a.Tipo)
			}
		}
	}
	return out
}

var (
	balancoMu         sync.Mutex
	balancoCache      map[string][]MesBalanco
	balancoEm         time.Time
	balancoCalculando bool
)

// balancosProntos — o balanço de todas as usinas que já estiver em memória (nil = ainda calculando). Lê ~3.500
// faturas (uns 30 s), então o cálculo roda por trás e a lista de usinas não espera por ele.
func balancosProntos(db *sql.DB) map[string][]MesBalanco {
	balancoMu.Lock()
	defer balancoMu.Unlock()
	if (balancoCache == nil || time.Since(balancoEm) > usinasTTL) && !balancoCalculando {
		balancoCalculando = true
		go func() {
			m, err := calcularBalancos(db, "")
			balancoMu.Lock()
			defer balancoMu.Unlock()
			balancoCalculando = false
			if err != nil {
				leituras.Registrar("balancosProntos", err)
				return
			}
			balancoCache, balancoEm = m, time.Now()
		}()
	}
	return balancoCache
}

// somaPorFatura — consulta "id_fatura, kWh" → mapa
func somaPorFatura(db *sql.DB, q string, args ...any) (map[string]float64, error) {
	rows, err := db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]float64{}
	for rows.Next() {
		var id string
		var v float64
		if err := rows.Scan(&id, &v); err != nil {
			return nil, err
		}
		out[id] = v
	}
	return out, rows.Err()
}

// calcularBalancos — balanço de uma usina (chave) ou de todas (chave vazia)
func calcularBalancos(db *sql.DB, chave string) (map[string][]MesBalanco, error) {
	var fats map[string]*uFat
	var err error
	onde, args := "", []any{}
	if chave == "" {
		fats, err = carregarFaturasUsinas(db)
	} else {
		fats, err = carregarFaturasUsinasOnde(db, usinaChaveUC+" = ?", chave)
		onde = " AND id_fatura IN (SELECT f.id_fatura FROM FATURA_USINA f WHERE " + usinaChaveUC + " = ?)"
		args = append(args, chave)
	}
	if err != nil {
		return nil, err
	}
	rateio, err := somaPorFatura(db, `SELECT id_fatura, SUM(kwh) FROM FATURA_USINA_GD
		WHERE tipo = 'rateio' AND kwh IS NOT NULL`+onde+` GROUP BY id_fatura`, args...)
	if err != nil {
		return nil, err
	}
	portal, err := somaPorFatura(db, `SELECT id_fatura, MAX(energia_gerada_kwh) FROM FT_USINAS_ACESSO_LANCAMENTOS
		WHERE id_fatura IS NOT NULL AND energia_gerada_kwh > 0`+onde+` GROUP BY id_fatura`, args...)
	if err != nil { // complemento: sem o portal o balanço sai só com as faturas
		leituras.Registrar("calcularBalancos", err)
		portal = nil
	}
	porUC := map[string][]*uFat{}
	for _, f := range fats {
		porUC[f.chave] = append(porUC[f.chave], f)
	}
	out := make(map[string][]MesBalanco, len(porUC))
	for ch, lst := range porUC {
		sort.Slice(lst, func(i, j int) bool { return lst[i].id < lst[j].id }) // ordem fixa entre faturas do mesmo mês
		out[ch] = calcularBalanco(lst, rateio, portal)
	}
	return out, nil
}

// GetUsinaBalanco — GET /api/v1/usinas/balanco?chave=<uc_chave>
func GetUsinaBalanco(c *gin.Context) {
	chave := c.Query("chave")
	if chave == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "chave obrigatória"})
		return
	}
	db, err := usinasDB()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "banco indisponível"})
		return
	}
	m, err := calcularBalancos(db, chave)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	meses := m[chave]
	if meses == nil {
		meses = []MesBalanco{}
	}
	c.JSON(http.StatusOK, gin.H{"meses": meses})
}
