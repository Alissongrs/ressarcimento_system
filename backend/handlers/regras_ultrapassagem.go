package handlers

// Ultrapassagem da demanda de GERAÇÃO/INJEÇÃO das usinas (23/12/2026).
// REN 1000/2021, art. 301 (redação da REN 1.059/2023): a ultrapassagem é devida quando a medida passa da contratada em
// mais de 1% na demanda contratada de injeção (consumidor e gerador) e em mais de 5% na de consumo.
// O período de testes (art. 311 e 313) é só da demanda de consumo.
//   F23 → cobrada sem a medida passar da contratada + 1%, cobrada sobre mais kW do que o excesso, ou com a demanda de
//         geração contratada impressa como zero (toda a injeção vira ultrapassagem)
//   F67 → devida: a medida passou da contratada + 1% (readequar o contrato)

import (
	"fmt"
	"math"
	"strings"
)

const (
	tolUltrapConsumo = 1.05
	tolUltrapInjecao = 1.01
)

// ultrapGeracao — item de ultrapassagem da demanda de geração/injeção. Olha também a descrição: parte da base guarda
// "Ultrap Ger"/"Ultrapassagem Geração" como DEMANDA_ULTRAPASSAGEM.
func ultrapGeracao(it uItem) bool {
	return it.comp == "DEMANDA_GERACAO_ULTRAPASSAGEM" ||
		(it.comp == "DEMANDA_ULTRAPASSAGEM" && reGeraMed.MatchString(strings.ToUpper(sem(it.desc))))
}

// medidaComPerdas — a distribuidora soma 1% ou 2,5% de perda de transformação à medida quando o medidor fica no
// secundário (art. 305). A fatura nem sempre diz qual: vale a que fecha com os kW cobrados; sem fechar, a própria medida.
func medidaComPerdas(med, ctr, q float64) float64 {
	for _, p := range []float64{1, 1.01, 1.025} {
		if math.Abs(med*p-ctr-q) <= 0.5 {
			return med * p
		}
	}
	return med
}

// demandaGeracao — contratada (e se veio impressa) e maior medida de geração/injeção, do quadro de demanda e do de medição
func demandaGeracao(f *uFat) (ctr float64, impressa bool, med float64) {
	for _, d := range f.dems {
		if d.tipo != "geracao" && d.tipo != "injecao" {
			continue
		}
		if d.ctr.Valid {
			impressa = true
			ctr = math.Max(ctr, d.ctr.Float64)
		}
		if d.med.Valid {
			med = math.Max(med, d.med.Float64)
		}
	}
	for _, m := range f.meds {
		g := strings.ToUpper(sem(m.grandeza))
		if !m.cons.Valid || !reGeraMed.MatchString(g) || !reDemMed.MatchString(g) || reReatMed.MatchString(g) ||
			strings.Contains(g, "DMCR") || strings.Contains(g, "CONTRAT") || strings.EqualFold(m.unid, "kWh") {
			continue
		}
		med = math.Max(med, m.cons.Float64)
	}
	return ctr, impressa, med
}

func regrasUltrapGeracao(f *uFat, sel map[string]bool) []Achado {
	if !sel["F23"] && !sel["F67"] {
		return nil
	}
	var q, v float64
	var desc []string
	for _, it := range f.itens {
		if ultrapGeracao(it) && nv(it.valor) > 0 && nv(it.qtd) > 0 {
			q += nv(it.qtd)
			v += nv(it.valor)
			desc = append(desc, strings.TrimSpace(it.desc))
		}
	}
	if q <= 0 {
		return nil
	}
	ctr, impressa, med := demandaGeracao(f)
	nome := strings.Join(desc, "; ")
	valorOK := !f.extraida || f.itensOK
	if med <= 0 {
		return nil // sem a medida na fatura não dá para julgar
	}
	if ctr <= 0 {
		if sel["F23"] && valorOK && impressa && math.Abs(q-med) <= math.Max(1, med*0.03) {
			return []Achado{{"F23", "ALERTA", fmt.Sprintf("%s: a fatura traz demanda de geração contratada de 0 kW e cobra como ultrapassagem, em dobro, toda a demanda injetada (%s kW, %s) — confira no contrato (CUSD) quantos kW de geração foram contratados",
				nome, kwBR(q), brl2(v)), 0, 0}}
		}
		return nil
	}
	mc := medidaComPerdas(med, ctr, q)
	if mc > ctr*3 && math.Abs(mc-ctr-q) > 0.5 {
		return nil // medida lida de outra coluna (kWh no lugar de kW)
	}
	perda := ""
	if mc > med {
		perda = fmt.Sprintf(" (%s kW com a perda de transformação)", kwBR(mc))
	}
	switch {
	case mc <= ctr*tolUltrapInjecao+0.01:
		if sel["F23"] && valorOK {
			nivel, val, det := nivelBase(f, v, "")
			return []Achado{{"F23", nivel, fmt.Sprintf("%s: %s kW de ultrapassagem de geração cobrados (%s) com demanda medida %s kW%s dentro da contratada %s kW + 1%% (REN 1000, art. 301)%s",
				nome, kwBR(q), brl2(v), kwBR(med), perda, kwBR(ctr), det), val, 0}}
		}
	default:
		var out []Achado
		if exc := mc - ctr; sel["F23"] && valorOK && q > exc+1 {
			out = append(out, Achado{"F23", "ALERTA", fmt.Sprintf("%s: %s kW cobrados de ultrapassagem de geração, mas medida %s − contratada %s = %s kW; a diferença vale %s — peça a memória de cálculo à distribuidora",
				nome, kwBR(q), kwBR(med), kwBR(ctr), kwBR(exc), brl2((q-exc)*v/q)), 0, 0})
		}
		if sel["F67"] {
			out = append(out, Achado{"F67", nivelOportunidade, fmt.Sprintf("ultrapassagem de demanda de geração/injeção cobrada (%s %s) com a demanda medida acima da contratada + 1%% (medida %s kW%s × contratada %s kW) — avaliar aumentar a demanda contratada",
				nome, brl2(v), kwBR(med), perda, kwBR(ctr)), rnd2(v), 0})
		}
		return out
	}
	return nil
}
