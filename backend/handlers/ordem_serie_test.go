package handlers

import (
	"sort"
	"testing"
)

func TestAntesNaSerie(t *testing.T) {
	// UC 10247730 (Hapvida): quatro leituras seguidas gravadas todas como 09/2026; a de 24/09 é a última
	v := []ordemFatura{
		{"inst:10247730", 24321, "2026-09-24", 70104, 590301},
		{"inst:10247730", 24321, "2026-06-23", 60434, 564729},
		{"inst:10247730", 24321, "2026-03-24", 50707, 564467},
		{"inst:10247730", 24320, "2026-08-24", 66000, 600000},
		{"inst:10247730", 24321, "2026-04-24", 54127, 564536},
		{"inst:10247730", 24321, "2026-05-23", 57421, 564607},
		{"inst:10", 24330, "2027-06-01", 1, 1},
	}
	sort.SliceStable(v, func(i, j int) bool { return antesNaSerie(v[i], v[j]) })
	for i, id := range []int64{1, 600000, 564467, 564536, 564607, 564729, 590301} {
		if v[i].id != id {
			t.Fatalf("posição %d: veio %d, esperado %d", i, v[i].id, id)
		}
	}
	// sem dia de leitura: desempata pela leitura anterior e depois pelo id
	if !antesNaSerie(ordemFatura{"a", 1, "", 10, 9}, ordemFatura{"a", 1, "", 20, 1}) ||
		!antesNaSerie(ordemFatura{"a", 1, "", 10, 1}, ordemFatura{"a", 1, "", 10, 2}) {
		t.Fatal("desempate por leitura anterior/id errado")
	}
}

func TestLeituraDepois(t *testing.T) {
	// 568534: gravada como 09/2026 com leitura de 28/08; a "anterior" (08/2026) tem leitura de 29/09
	if leituraDepois("2026-09-29", "2026-08-28") || leituraDepois("2026-08-28", "2026-08-28") {
		t.Fatal("leitura fora de ordem aceita como seguida")
	}
	if !leituraDepois("2026-08-28", "2026-09-29") || !leituraDepois("", "2026-09-29") || !leituraDepois("2026-08-28", "") {
		t.Fatal("leitura em ordem ou sem data recusada")
	}
}
