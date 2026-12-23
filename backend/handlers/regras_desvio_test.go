package handlers

import "testing"

func f01De(grupo, medAnt, med string, ant, atu, faturado float64) bool {
	return AvaliarDesvio(FaturaDesvio{Grupo: grupo, MedidorAnt: medAnt, Medidor: med,
		Postos: []PostoLeitura{{Posto: "FP", LeituraAnterior: ant, LeituraAtual: atu, Constante: 1, ConsumoFaturado: faturado}}}).F01
}

func TestF01MinimoETrocaDeMedidor(t *testing.T) {
	casos := []struct {
		nome               string
		grupo, medAnt, med string
		ant, atu, faturado float64
		quer               bool
	}{
		{"mínimo de 100 kWh no grupo B (621183)", "B", "123456", "123456", 19024, 19114, 100, false},
		{"100 kWh no grupo A não é mínimo", "A", "123456", "123456", 19024, 19114, 100, true},
		{"mediu mais do que os 100 faturados", "B", "123456", "123456", 19000, 19120, 100, true},
		{"medidor novo no ciclo (623881)", "B", "30001111", "40002222", 0, 1913, 2583, false},
		{"leitura zero sem troca de medidor", "B", "40002222", "40002222", 0, 1913, 2583, true},
		{"divergência comum continua", "B", "40002222", "40002222", 1000, 2000, 1200, true},
	}
	for _, c := range casos {
		if got := f01De(c.grupo, c.medAnt, c.med, c.ant, c.atu, c.faturado); got != c.quer {
			t.Errorf("%s: F01 = %v, quer %v", c.nome, got, c.quer)
		}
	}
}

func TestTrocouMedidorPrefixo(t *testing.T) {
	if trocouMedidor("R01397144", "UQM9HDN25R01397144") {
		t.Error("o mesmo medidor com prefixo não é troca (590761)")
	}
	if !trocouMedidor("7728865", "UQM9HDN26C01748240") {
		t.Error("medidores diferentes são troca (554823)")
	}
}
