package handlers

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"ressarcimento-backend/procedit"
)

func TestPedidoEraLeitura(t *testing.T) {
	base := "Relatório das faturas da Unidade Consumidora 39878984 da concessionária Equatorial Ma"
	casos := []struct {
		nome, msg, acao string
		quer            bool
	}{
		{"fatura", base, "", true},
		{"#87 já corrompido por uma correção", base + "\n\n[Correção de Eliane]: Sure eu preciso das faturas em PDF", `{"op":"editar_processo"}`, true},
		{"relatório", "relatório da Claro", `{"op":"relatorio","relatorio":"processos_cliente"}`, true},
		{"alteração", "alterar o cliente do processo 16533 para CLARO", `{"op":"editar_processo"}`, false},
		{"alteração sem ação pronta", "mover o processo 16533 para ouvidoria", "", false},
	}
	for _, c := range casos {
		if got := pedidoEraLeitura(c.msg, c.acao); got != c.quer {
			t.Errorf("%s: %v, quero %v", c.nome, got, c.quer)
		}
	}
}

func TestMesmaAcaoVaiParaWorker(t *testing.T) {
	a := procedit.AcaoFaturas("fatura de 10/2026 da unidade 0000603104002")
	b := procedit.AcaoFaturas("fatura de 10/2026 da unidade 0000603104002")
	b.Params["perfil"] = "solicitante"
	j, _ := json.Marshal(b)
	if !mesmaAcao(a, string(j)) {
		t.Error("mesma consulta (só muda o perfil) devia ser igual")
	}
	if mesmaAcao(procedit.AcaoFaturas("fatura de 11/2026 da unidade 0000603104002"), string(j)) {
		t.Error("outro mês é outra consulta")
	}
	if mesmaAcao(a, "") {
		t.Error("sem ação anterior não é igual")
	}
}

func TestTextoDasRespostas(t *testing.T) {
	msg := "Preciso da fatura de outubro/2026\n\n[Resposta do solicitante]\n- Não encontrei a 69.716.055-70. Qual a unidade? → 39026600"
	txt := textoDasRespostas(msg)
	if strings.Contains(txt, "69.716") {
		t.Fatalf("a pergunta não faz parte do pedido: %q", txt)
	}
	if a := procedit.AcaoFaturas(txt); a == nil || a.Params["ucs"] != "39026600" || a.Params["meses"] != "2026-10" {
		t.Fatalf("resposta não completou o pedido: %+v", a)
	}
}

func TestVigiaAvisaSoOQueMudou(t *testing.T) {
	lista := make(chan []pedidoVisto, 4)
	atual := []pedidoVisto{{id: 1, usuario: 7, status: "aprovado"}, {id: 2, usuario: 8, status: "aprovado"}}
	v := &vigiaPedidos{inscr: map[int64]map[chan []byte]bool{}, passo: 5 * time.Millisecond}
	v.ler = func() ([]pedidoVisto, error) {
		select {
		case atual = <-lista:
		default:
		}
		return atual, nil
	}
	ch, sair := v.inscrever(7)
	select {
	case m := <-ch:
		t.Fatalf("não devia avisar o que já existia: %s", m)
	case <-time.After(40 * time.Millisecond):
	}
	lista <- []pedidoVisto{{id: 1, usuario: 7, status: "executado"}, {id: 2, usuario: 8, status: "executado"}}
	select {
	case m := <-ch:
		if !strings.Contains(string(m), `"id":1`) || !strings.Contains(string(m), "executado") {
			t.Fatalf("aviso errado: %s", m)
		}
	case <-time.After(time.Second):
		t.Fatal("não avisou a mudança")
	}
	select {
	case m := <-ch:
		t.Fatalf("aviso de pedido de outra pessoa: %s", m)
	case <-time.After(30 * time.Millisecond):
	}
	sair()
	time.Sleep(30 * time.Millisecond)
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.rodando {
		t.Error("sem ninguém conectado a consulta deve parar")
	}
}
