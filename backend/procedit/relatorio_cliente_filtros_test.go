package procedit

import "testing"

// Pedido real de 05/11/2026 (nº 41): "apenas com as unidades que estão Em análise" — o
// relatório automático do cliente ignorava o filtro e devolvia todos os 52 processos.
func TestRelatorioClienteFiltros(t *testing.T) {
	pc := relatorioByChave("processos_cliente")
	casos := []struct {
		frase                          string
		status, deferidos, indeferidos string
	}{
		{"relatorio em excel de todos os processos do hospital albert einstein somente com as unidades que estao em analise", "Em análise", "", ""},
		{"planilha dos processos da claro indeferidos", "", "", "1"},
		{"planilha dos processos da claro deferidos em 2026", "", "1", ""},
		{"lista dos processos da alloha aguardando retorno ou pendentes", "Aguardando retorno|Pendente", "", ""},
		{"excel dos processos da alloha pendentes de envio", "", "", ""},
		{"excel de todos os processos da claro", "", "", ""},
	}
	for _, c := range casos {
		p := pc.params(norm(c.frase))
		if p["status"] != c.status || p["deferidos"] != c.deferidos || p["indeferidos"] != c.indeferidos {
			t.Errorf("%q → status=%q deferidos=%q indeferidos=%q; queria %q %q %q",
				c.frase, p["status"], p["deferidos"], p["indeferidos"], c.status, c.deferidos, c.indeferidos)
		}
	}
	if pc.match(norm("excel dos processos da claro na etapa contestacao")) {
		t.Error("filtro de etapa não é aplicado pelo relatório automático: deveria ir para o worker")
	}
	if !pc.match(norm("excel dos processos da claro em analise")) {
		t.Error("relatório com filtro de status deveria casar")
	}
}
