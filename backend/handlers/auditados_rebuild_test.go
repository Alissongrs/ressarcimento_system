package handlers

import "testing"

func TestTrocaSegura(t *testing.T) {
	casos := []struct {
		motor, aud, antes, novos int
		ok                       bool
	}{
		{0, 1900, 52, 0, false},    // motor sem dados
		{2690, 0, 52, 0, false},    // leitura da FDE sem dados
		{2690, 1900, 52, 5, false}, // caiu demais
		{2690, 1900, 52, 24, true}, // caso real de 23/12/2026
		{2690, 1900, 3, 0, true},   // lista pequena toda decidida
		{2690, 1900, 0, 9, true},
	}
	for _, c := range casos {
		if (trocaSegura(c.motor, c.aud, c.antes, c.novos) == nil) != c.ok {
			t.Errorf("%+v: esperava ok=%v", c, c.ok)
		}
	}
}

func TestLerSegmentos(t *testing.T) {
	if lerSegmentos("") != nil || len(lerSegmentos("gd,grupo_a")) != 2 {
		t.Fatal("segmentos lidos errado")
	}
}
