package handlers

import "testing"

func TestDiasDepoisDoLimite(t *testing.T) {
	casos := []struct {
		nome, etapa, limite, leitura string
		quer                         int // -1 = sem contagem
	}{
		{"obra Poconé 1.1", "obra", "2024-02-29", "2025-03-26", 391},
		{"conexão prevista Colorado 1.1", "conexao_prevista", "2024-06-28", "2024-12-31", 186},
		{"orçamento não usa a leitura", "orcamento", "2023-02-18", "2025-07-31", -1},
		{"sem limite", "obra", "", "2023-03-31", -1},
		{"sem leitura", "obra", "2024-02-29", "", -1},
		{"leitura antes do limite", "obra", "2024-02-29", "2024-01-10", -1},
		{"leitura no dia do limite", "obra", "2024-02-29", "2024-02-29", -1},
	}
	for _, c := range casos {
		got := diasDepoisDoLimite(c.etapa, c.limite, c.leitura)
		if (got == nil) != (c.quer < 0) || (got != nil && *got != c.quer) {
			t.Errorf("%s: veio %v, queria %d", c.nome, got, c.quer)
		}
	}
}
