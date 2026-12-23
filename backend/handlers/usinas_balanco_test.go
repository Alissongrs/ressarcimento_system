package handlers

import (
	"database/sql"
	"testing"
)

func fatBal(id, mes string, gd map[string]float64) *uFat {
	f := &uFat{id: id, mes: mes}
	for t, v := range gd {
		f.gd = append(f.gd, uGD{tipo: t, posto: "FORA_PONTA", kwh: sql.NullFloat64{Float64: v, Valid: true}})
	}
	return f
}

func contarAvisos(l []MesBalanco) int {
	n := 0
	for _, m := range l {
		n += len(m.Avisos)
	}
	return n
}

func tiposAviso(m MesBalanco) map[string]float64 {
	out := map[string]float64{}
	for _, a := range m.Avisos {
		out[a.Tipo] = a.KWh
	}
	return out
}

func TestBalancoSaltoDeSaldo(t *testing.T) {
	b := calcularBalanco([]*uFat{
		fatBal("b", "2026-02", map[string]float64{"saldo_anterior": 700, "injetada": 100, "saldo_atual": 800}),
		fatBal("a", "2026-01", map[string]float64{"injetada": 1000, "saldo_atual": 1000}),
	}, nil, nil)
	if b[0].Mes != "2026-01" || len(b[0].Avisos) != 0 {
		t.Fatalf("ordem ou aviso indevido no 1º mês: %+v", b[0])
	}
	if kwh := tiposAviso(b[1])["salto_saldo"]; kwh != 300 {
		t.Fatalf("esperava 300 kWh a menos, veio %v", kwh)
	}
	if b[1].NaoImpressa == nil || *b[1].NaoImpressa != 0 {
		t.Fatalf("a conta do mês fecha com o saldo anterior impresso: %+v", b[1])
	}
}

func TestBalancoMesFaltandoNaoComparaSaldo(t *testing.T) {
	b := calcularBalanco([]*uFat{
		fatBal("a", "2026-01", map[string]float64{"saldo_atual": 1000}),
		fatBal("c", "2026-03", map[string]float64{"saldo_anterior": 400, "injetada": 0, "saldo_atual": 400}),
	}, nil, nil)
	if len(b[1].Avisos) != 0 {
		t.Fatalf("há um mês sem fatura no meio, não dá para acusar: %+v", b[1].Avisos)
	}
}

func TestBalancoSaldoParadoAvisaUmaVez(t *testing.T) {
	var l []*uFat
	for i, m := range []string{"2026-01", "2026-02", "2026-03", "2026-04"} {
		l = append(l, fatBal(string(rune('a'+i)), m, map[string]float64{"saldo_atual": 500}))
	}
	b := calcularBalanco(l, nil, nil)
	if contarAvisos(b) != 1 || tiposAviso(b[3])["saldo_parado"] != 500 {
		t.Fatalf("esperava um aviso só, na última fatura: %+v", b)
	}
	z := calcularBalanco([]*uFat{fatBal("a", "2026-01", map[string]float64{"saldo_atual": 0}),
		fatBal("b", "2026-02", map[string]float64{"saldo_atual": 0}), fatBal("c", "2026-03", map[string]float64{"saldo_atual": 0})}, nil, nil)
	if contarAvisos(z) != 0 {
		t.Fatal("saldo zerado não é saldo parado")
	}
}

func TestBalancoRateioPortalEAusentes(t *testing.T) {
	b := calcularBalanco([]*uFat{
		fatBal("a", "2026-01", map[string]float64{"saldo_atual": 100}),
		fatBal("b", "2026-02", map[string]float64{"saldo_atual": 150}),
	}, map[string]float64{"b": 900}, map[string]float64{"b": 1000})
	m := b[1]
	if m.FonteInjetada != "portal" || *m.Injetada != 1000 || *m.Enviada != 900 {
		t.Fatalf("rateio/portal não entraram: %+v", m)
	}
	if m.Compensada != nil || b[0].Injetada != nil {
		t.Fatal("número que a fatura não traz tem de ficar nulo, não zero")
	}
	if *m.NaoImpressa != 50 { // 100 + 1000 − 900 − 150
		t.Fatalf("saída não impressa = %v", *m.NaoImpressa)
	}
}

func TestBalancoSaldoAnteriorNegativoNaoCompara(t *testing.T) {
	b := calcularBalanco([]*uFat{
		fatBal("a", "2026-01", map[string]float64{"saldo_atual": 258157}),
		fatBal("b", "2026-02", map[string]float64{"saldo_anterior": -39303, "injetada": 39400, "saldo_atual": 39303}),
	}, nil, nil)
	if contarAvisos(b) != 0 || b[1].NaoImpressa != nil {
		t.Fatalf("saldo anterior negativo é movimento do mês, não saldo: %+v", b[1])
	}
}
