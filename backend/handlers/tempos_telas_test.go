package handlers

import "testing"

func TestMedicaoValida(t *testing.T) {
	casos := []struct {
		m  medicaoTela
		ok bool
	}{
		{medicaoTela{Tela: "Auditoria_Faturas", Aba: "agua", Ms: 1200}, true},
		{medicaoTela{Tela: "auditoria", Aba: "", Ms: 0}, true},
		{medicaoTela{Tela: "", Ms: 10}, false},
		{medicaoTela{Tela: "x'; DROP TABLE", Ms: 10}, false},
		{medicaoTela{Tela: "auditoria", Aba: "a b", Ms: 10}, false},
		{medicaoTela{Tela: "auditoria", Ms: -1}, false},
		{medicaoTela{Tela: "auditoria", Ms: temposMaxMs + 1}, false},
	}
	for _, cs := range casos {
		m := cs.m
		if got := medicaoValida(&m); got != cs.ok {
			t.Errorf("%+v: %v, esperado %v", cs.m, got, cs.ok)
		}
	}
}

func TestResumirTempos(t *testing.T) {
	tela := []string{"auditoria", "auditoria", "auditoria", "auditoria", "auditoria", "auditoria"}
	aba := []string{"agua", "agua", "agua", "agua", "energia", "energia"}
	ms := []int{100, 400, 200, 300, 5000, 7000}
	ok := []bool{true, true, false, true, true, true}
	r := resumirTempos(tela, aba, ms, ok)
	if len(r) != 2 || r[0].Aba != "energia" { // mais lenta primeiro
		t.Fatalf("ordem: %+v", r)
	}
	e, a := r[0], r[1]
	if e.Vezes != 2 || e.Max != 7000 || e.P90 != 7000 {
		t.Errorf("energia: %+v", e)
	}
	if a.Vezes != 4 || a.Falhas != 1 || a.Mediana != 200 || a.P90 != 400 || a.Max != 400 {
		t.Errorf("agua: %+v", a)
	}
	if percentil(nil, 0.5) != 0 {
		t.Error("percentil de lista vazia")
	}
}
