package saude

import (
	"strings"
	"testing"

	"ressarcimento-backend/leituras"
)

func TestResumoLeituras(t *testing.T) {
	s := ResumoLeituras([]leituras.Lugar{{Onde: "ListarProcessos", Qtd: 2}, {Onde: "GetDimensoes", Qtd: 1}}, 3, "GetDimensoes: conexão caiu")
	for _, parte := range []string{"3 leitura(s)", "ListarProcessos (2)", "GetDimensoes (1)", "Último: GetDimensoes: conexão caiu"} {
		if !strings.Contains(s, parte) {
			t.Errorf("resumo sem %q: %s", parte, s)
		}
	}
	muitos := []leituras.Lugar{{Onde: "a", Qtd: 1}, {Onde: "b", Qtd: 1}, {Onde: "c", Qtd: 1}, {Onde: "d", Qtd: 1}, {Onde: "e", Qtd: 1}, {Onde: "f", Qtd: 1}, {Onde: "g", Qtd: 1}}
	if s := ResumoLeituras(muitos, 7, ""); !strings.Contains(s, "+2 lugar(es)") {
		t.Errorf("deveria resumir os lugares além de 5: %s", s)
	}
}
