package handlers

import (
	"database/sql"
	"testing"
)

func TestUltrapassagemGeracao(t *testing.T) {
	n := func(v float64) sql.NullFloat64 { return sql.NullFloat64{Float64: v, Valid: true} }
	fat := func(comp, desc string, q, v, ctr, med float64) *uFat {
		f := &uFat{subgrupo: "A4", itens: []uItem{{comp: comp, desc: desc, qtd: n(q), valor: n(v)}},
			dems: []uDem{{tipo: "geracao", posto: "GERACAO", ctr: n(ctr)}}}
		if med > 0 {
			f.meds = []uMed{{grandeza: "DEMANDA GERAÇÃO - KW", posto: "FORA_PONTA", unid: "kW", cons: n(med)}}
		}
		return f
	}
	const g = "DEMANDA_GERACAO_ULTRAPASSAGEM"
	for _, c := range []struct {
		nome          string
		f             *uFat
		codigo, nivel string // "" = nenhum achado
		valor         float64
	}{
		{"0,48% acima: indevida", fat(g, "DEMANDA ULTRA. GERAÇÃO", 4.784, 179.77, 1000, 1004.784), "F23", "ERRO", 179.77},
		{"3,6% acima: devida", fat("DEMANDA_ULTRAPASSAGEM", "Ultrapassagem Geração", 36, 1254.08, 1000, 1036), "F67", nivelOportunidade, 1254.08},
		{"perda de 2,5% explica os kW: devida", fat(g, "Demanda Ultrapassagem Geração (kW)", 5.33, 188.15, 300, 297.88), "F67", nivelOportunidade, 188.15},
		{"kW acima do excesso", fat(g, "Ultrap Demanda Injetada kW", 127, 3202.58, 5000, 5090), "F23", "ALERTA", 0},
		{"contratada zero", fat(g, "Ultrap.Dem.Injeção", 537.6, 21865.75, 0, 537.6), "F23", "ALERTA", 0},
		{"sem medida", fat(g, "Ultrapassagem Geração", 95.36, 3000, 1000, 0), "", "", 0},
		{"medida em kWh", fat(g, "Uso Sist Distr Ultrap Ger [kW]", 208.16, 3000, 2500, 419692), "", "", 0},
		{"ultrapassagem de consumo", fat("DEMANDA_ULTRAPASSAGEM", "Ultrapassagem kW HFP/Único", 36, 100, 1000, 1036), "", "", 0},
	} {
		a := regrasUltrapGeracao(c.f, map[string]bool{"F23": true, "F67": true})
		if c.codigo == "" {
			if len(a) != 0 {
				t.Errorf("%s: esperava nada, veio %+v", c.nome, a)
			}
			continue
		}
		if len(a) == 0 || a[0].Codigo != c.codigo || a[0].Nivel != c.nivel || a[0].Valor != c.valor {
			t.Errorf("%s: esperava %s/%s/%.2f, veio %+v", c.nome, c.codigo, c.nivel, c.valor, a)
		}
	}
}

func TestUltrapassagemConsumoComPerda(t *testing.T) {
	n := func(v float64) sql.NullFloat64 { return sql.NullFloat64{Float64: v, Valid: true} }
	// medida 520 × 1,025 = 533 kW: passa dos 525 kW do limite e os 33 kW cobrados fecham
	f := &uFat{subgrupo: "A4", contr: map[string]float64{"UNICO": 500},
		itens: []uItem{{comp: "DEMANDA_ULTRAPASSAGEM", desc: "Demanda Ultrapassagem", qtd: n(33), valor: n(1000)}},
		meds:  []uMed{{grandeza: "DEMANDA ATIVA", posto: "UNICO", unid: "kW", cons: n(520)}}}
	if a := regrasExtraFatura(f, map[string]bool{"F23": true}); len(a) != 0 {
		t.Errorf("a perda de transformação explica a cobrança: %+v", a)
	}
	f.itens[0].qtd = n(20) // 520 − 500, sem perda: dentro dos 5%
	if a := regrasExtraFatura(f, map[string]bool{"F23": true}); len(a) != 1 || a[0].Nivel != "ERRO" {
		t.Errorf("medida dentro dos 5%% devia ser ERRO: %+v", a)
	}
}
