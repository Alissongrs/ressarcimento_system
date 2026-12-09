package services

import "testing"

func TestResumoParadas(t *testing.T) {
	l := func(m ...string) []SolicitacaoParada {
		out := []SolicitacaoParada{}
		for _, x := range m {
			out = append(out, SolicitacaoParada{Motivo: x})
		}
		return out
	}
	casos := map[string][]SolicitacaoParada{
		"":                           l(),
		"3 parado(s) há mais de 24h": l("parado", "parado", "parado"),
		"2 parado(s) há mais de 24h e 1 com erro":                                  l("parado", "erro", "parado"),
		"1 parado(s) há mais de 24h, 1 com erro e 1 reprovado(s) pelo solicitante": l("reprovado", "erro", "parado"),
	}
	for want, in := range casos {
		if got := ResumoParadas(in); got != want {
			t.Errorf("ResumoParadas = %q; queria %q", got, want)
		}
	}
}
