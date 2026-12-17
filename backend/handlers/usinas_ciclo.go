package handlers

// Apontamento de ciclo da usina: cruza a âncora de ligação (DM_USINAS) com a 1ª fatura capturada
// e o saldo acumulado de GD impresso nela. Pega duas surpresas que a documentação do ciclo revela:
//   - saldo_sem_geracao: 1ª fatura logo após a ligação já traz saldo de créditos alto, sem geração que o justifique;
//   - fatura_antes_ligacao: a 1ª fatura é anterior à data de ligação cadastrada (COD provavelmente errado).
// Somente leitura; cache próprio com TTL (não reparse os JSONs a cada clique).

import (
	"database/sql"
	"encoding/json"
	"strconv"
	"sync"
	"time"
)

// kwhBR formata um valor em kWh com separador de milhar brasileiro e sem casas decimais (ex.: 1576658 -> "1.576.658").
func kwhBR(v float64) string {
	n := int64(v + 0.5)
	neg := n < 0
	if neg {
		n = -n
	}
	s := strconv.FormatInt(n, 10)
	var b []byte
	for i, c := range []byte(s) {
		if i > 0 && (len(s)-i)%3 == 0 {
			b = append(b, '.')
		}
		b = append(b, c)
	}
	if neg {
		return "-" + string(b)
	}
	return string(b)
}

// AnomaliaCiclo — resultado por usina (chave = uc_chave), com a evidência numérica.
type AnomaliaCiclo struct {
	Alerta      string  `json:"alerta"`       // "saldo_sem_geracao" | "fatura_antes_ligacao" | ""
	Texto       string  `json:"texto"`        // frase pronta com os números (evidência)
	SaldoAcum   float64 `json:"saldo_acum"`   // Saldo Acumulado (kWh) na 1ª fatura
	Injetada    float64 `json:"injetada"`     // energia injetada/gerada (kWh) no mês da 1ª fatura
	MesPrimeira string  `json:"mes_primeira"` // YYYY-MM da 1ª fatura
	Ligacao     string  `json:"ligacao"`      // YYYY-MM-DD da âncora de ligação
	GapMeses    int     `json:"gap_meses"`    // meses entre ligação e 1ª fatura (negativo = faturou antes)
}

// gdLancamento — uma linha do bloco GD dentro de dados_json.
type gdLancamento struct {
	Tipo string  `json:"tipo"`
	KWh  float64 `json:"kwh"`
}

type gdBloco struct {
	GD struct {
		Lancamentos []gdLancamento `json:"lancamentos"`
	} `json:"gd"`
}

// somaGDTipo soma os kwh dos lançamentos GD de um dado tipo ('saldo_atual', 'injetada', ...).
func somaGDTipo(dadosJSON []byte, tipo string) float64 {
	if len(dadosJSON) == 0 {
		return 0
	}
	var b gdBloco
	if json.Unmarshal(dadosJSON, &b) != nil {
		return 0
	}
	s := 0.0
	for _, l := range b.GD.Lancamentos {
		if l.Tipo == tipo {
			s += l.KWh
		}
	}
	return s
}

var (
	ciclosCacheMu sync.Mutex
	ciclosCache   map[string]AnomaliaCiclo
	ciclosCacheEm time.Time
)

// ciclosCacheGet — mapa chave→AnomaliaCiclo, recalculado quando o cache expira (TTL da tela de usinas).
func ciclosCacheGet(db *sql.DB) map[string]AnomaliaCiclo {
	ciclosCacheMu.Lock()
	defer ciclosCacheMu.Unlock()
	if ciclosCache != nil && time.Since(ciclosCacheEm) <= usinasTTL {
		return ciclosCache
	}
	m, err := calcularCiclos(db)
	if err != nil || m == nil {
		if ciclosCache != nil {
			return ciclosCache // mantém o anterior em caso de erro
		}
		return map[string]AnomaliaCiclo{}
	}
	ciclosCache, ciclosCacheEm = m, time.Now()
	return ciclosCache
}

// calcularCiclos lê a 1ª fatura de cada usina (menor mes_referencia) com o dados_json e a âncora de ligação,
// e classifica a anomalia de ciclo. Uma linha por usina (uc_chave).
func calcularCiclos(db *sql.DB) (map[string]AnomaliaCiclo, error) {
	q := `SELECT z.ch, z.mes1, z.dados_json, COALESCE(z.injet,0),
		(SELECT dm.ligacao_ancora FROM DM_USINAS dm
		   WHERE dm.pasta_usina_thopen = z.pasta OR dm.nome = z.pasta
		   ORDER BY (dm.pasta_usina_thopen = z.pasta) DESC LIMIT 1) AS ligacao
	FROM (
		SELECT ` + usinaChaveUC + ` AS ch, COALESCE(f.pasta_usina,'') AS pasta,
		       f.mes_referencia AS mes1, f.dados_json AS dados_json,
		       f.kwh_injetada_total AS injet,
		       ROW_NUMBER() OVER (PARTITION BY ` + usinaChaveUC + ` ORDER BY f.mes_referencia) AS rn
		FROM FATURA_USINA f
		WHERE f.duplicata_de IS NULL
		  AND COALESCE(f.tipo_documento,'fatura_energia') NOT LIKE 'demonstrativo%'
		  AND f.mes_referencia REGEXP '^[0-9]{4}-[0-9]{2}' AND COALESCE(f.uc,'') <> ''
	) z
	WHERE z.rn = 1`
	rows, err := db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]AnomaliaCiclo{}
	for rows.Next() {
		var ch, mes1 string
		var dados []byte
		var injet float64
		var lig sql.NullTime
		if rows.Scan(&ch, &mes1, &dados, &injet, &lig) != nil {
			continue
		}
		if ch == "" || !lig.Valid {
			continue // sem âncora de ligação não dá pra avaliar o ciclo
		}
		saldo := somaGDTipo(dados, "saldo_atual")
		gap := mesesEntre(lig.Time.Format("2006-01"), mes1)
		a := AnomaliaCiclo{
			SaldoAcum: saldo, Injetada: injet, MesPrimeira: mes1,
			Ligacao: lig.Time.Format("2006-01-02"), GapMeses: gap,
		}
		// saldo acumulado alto perto da ligação, sem geração que o explique
		absGap := gap
		if absGap < 0 {
			absGap = -absGap
		}
		if absGap <= 3 && saldo > 50000 && injet < saldo*0.5 {
			a.Alerta = "saldo_sem_geracao"
			a.Texto = "1ª fatura (" + mes1 + ") com saldo acumulado de " + kwhBR(saldo) +
				" kWh, mas apenas " + kwhBR(injet) + " kWh injetados no mês — saldo sem geração que o justifique."
		} else if gap < 0 {
			a.Alerta = "fatura_antes_ligacao"
			a.Texto = "Faturando desde " + mes1 + ", antes da data de ligação cadastrada (" +
				lig.Time.Format("01/2006") + ") — COD provavelmente defasado."
		}
		if a.Alerta != "" {
			out[ch] = a
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}
