package handlers

import (
	"strings"
	"testing"
)

func TestLerDeltasOpenAI(t *testing.T) {
	var partes []string
	cole := func(s string) { partes = append(partes, s) }
	ok := "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"Olá, \"}}]}\n\n: ping\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"tudo bem\"}}]}\n\ndata: [DONE]\n\n"
	got, err := lerDeltasOpenAI(strings.NewReader(ok), cole)
	if err != nil || got != "Olá, tudo bem" || len(partes) != 2 {
		t.Fatalf("got=%q err=%v partes=%v", got, err, partes)
	}
	if _, err := lerDeltasOpenAI(strings.NewReader("data: {\"choices\":[{\"delta\":{\"content\":\"meia resp\"}}]}\n\n"), cole); err == nil {
		t.Error("resposta cortada não pode passar como completa")
	}
	if _, err := lerDeltasOpenAI(strings.NewReader("data: {\"error\":{\"message\":\"limite\"}}\n\n"), cole); err == nil || !strings.Contains(err.Error(), "limite") {
		t.Errorf("erro do modelo sumiu: %v", err)
	}
}

func TestUcsDaPerguntaFormatos(t *testing.T) {
	for q, quer := range map[string]string{
		"tem fatura da unidade consumidora 2.959.734.045-69?": "2.959.734.045-69",
		"faturas da unidade 0000603104002 de outubro":         "0000603104002",
		"status da UC 38946823":                               "38946823",
		"qual o andamento do processo 16533?":                 "",
	} {
		if got := strings.Join(ucsDaPergunta(q), ","); got != quer {
			t.Errorf("%q → %q, quero %q", q, got, quer)
		}
	}
}
