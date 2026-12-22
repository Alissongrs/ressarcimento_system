package procedit

import (
	"strings"
	"testing"
	"time"
)

// Frases REAIS da fila (o nº é o do pedido em FT_SOLICITACOES).
func TestPedidoDeFatura(t *testing.T) {
	casos := []struct{ nome, msg, ucs, meses string }{
		{"#91", "Relatório da fatura dos meses de 08, 09 e 10/2026 da unidade consumidora 0000603104002 no banco da Claro.\n[Texto original do usuário] preciso da fatura dos meses de 08, 09 e 10/2026 da unidade 0000603104002 no banco da Claro", "0000603104002", "2026-08,2026-09,2026-10"},
		{"#90", ". Sure preciso da fatura de setembro/2026, Outubro/2026, novembro/2026 e dezembro/2026 da UC 38946823 - nova UC 2.959.734.045-69 da Concessionária Elektro", "38946823,2.959.734.045-69", "2026-09,2026-10,2026-11,2026-12"},
		{"#87", ". Sure, preciso que acha as faturas de 10/2024 a 04/2025 da Unidade Consumidora 39878984 (Equatorial Ma)", "39878984", "2024-10,2024-11,2024-12,2025-01,2025-02,2025-03,2025-04"},
		{"#86", ". Sure preciso da fatura 10/2026 da UC 4.403.611.059-76 - Concessionária light", "4.403.611.059-76", "2026-10"},
		{"#80", ". Sure, preciso que ache as faturas de 10/2026 e 11/2026 da UC 2.921.040.045-05. Distribuidora Elektro", "2.921.040.045-05", "2026-10,2026-11"},
		{"#69", "preciso da fatura do mês 08/2026 da uc 56583998 da Claro", "56583998", "2026-08"},
		{"#53", ". Supe preciso das faturas de Março/2020, abril/2020, e maio/2020 da UC 414112204", "414112204", "2020-03,2020-04,2020-05"},
		{"#48", "me traga os links das faturas da uc 0000492749002-10 no banco da Claro", "0000492749002-10", ""},
		{"#47", "acesse o banco de faturas da Claro e me traga as faturas emitidas com a UC 0000492749002-10", "0000492749002-10", ""},
		{"#15", "busque nas faturas da CLARO a fatura de set/2026 da unidade 2.964.616.011-87", "2.964.616.011-87", "2026-09"},
		{"#10 (medidor não é unidade)", "UC 5/2445677-4\n \nMedidor 00008363771\n \nFaturas 11/08/2025 e 22/04/2026", "5/2445677-4", "2025-08,2026-04"},
		{"2ª via", "manda a segunda via da instalação 12345678 de março de 2026", "12345678", "2026-03"},
		{"água não vira tarefa de sincronizar", "traga a fatura de água da unidade 12345678 de 08/2026", "12345678", "2026-08"},
	}
	for _, c := range casos {
		a := AcaoFaturas(c.msg)
		if a == nil {
			t.Errorf("%s: não reconheceu como pedido de fatura", c.nome)
			continue
		}
		if a.Params["ucs"] != c.ucs || a.Params["meses"] != c.meses {
			t.Errorf("%s: ucs=%q meses=%q; quero ucs=%q meses=%q", c.nome, a.Params["ucs"], a.Params["meses"], c.ucs, c.meses)
		}
		if p, ok := interpretar(c.msg); !ok || p.op != "relatorio" || p.relatorio != relFaturasUC {
			t.Errorf("%s: interpretar deu op=%q relatorio=%q", c.nome, p.op, p.relatorio)
		}
		if !EhLeitura(c.msg, a) || !EhComando(c.msg) {
			t.Errorf("%s: deveria ser leitura e ir direto para a fila", c.nome)
		}
	}
}

func TestNaoEhPedidoDeFatura(t *testing.T) {
	for _, m := range []string{
		"me informe o outro número de UC que corresponda a uc 4000458752 nas faturas da Claro.",
		"altere a regra no sistema da R05 - Energia injetada não compensada: a fatura da unidade geradora 12345678",
		"Teste das regras nas 2 faturas (Celesc jan/26 e Enel CE set/25)",
		"Faturas do projeto piloto",
		"relatório dos processos da claro com as faturas de 2026",
		"quantas faturas a unidade 12345678 tem com divergência?",
		"alterar a UC do processo 16533 para 39878984 conforme a fatura",
		"Relatório de protocolos ANEEL",
	} {
		if a := AcaoFaturas(m); a != nil {
			t.Errorf("não devia ser pedido de fatura: %q → %v", m, a.Params)
		}
	}
}

func TestMesesDoTexto(t *testing.T) {
	hoje := time.Date(2026, 12, 22, 0, 0, 0, 0, time.UTC)
	for txt, quer := range map[string]string{
		"set a dez de 2026":               "2026-09,2026-10,2026-11,2026-12",
		"setembro a fevereiro de 2026":    "2025-09,2025-10,2025-11,2025-12,2026-01,2026-02",
		"novembro de 2025 a janeiro":      "2025-11,2025-12,2026-01",
		"janeiro e marco":                 "2026-01,2026-03",
		"2026-08":                         "2026-08",
		"10/26":                           "2026-10",
		"as 3 faturas":                    "",
		"ultimas 6 faturas":               "",
		"08/2026, 10/2026 e 12/2026":      "2026-08,2026-10,2026-12",
		"mes 07 e 08 de 2026":             "2026-07,2026-08",
		"fatura de maio/2025, junho/2025": "2025-05,2025-06",
	} {
		if got := strings.Join(mesesDoTexto(txt, hoje), ","); got != quer {
			t.Errorf("%q → %q; quero %q", txt, got, quer)
		}
	}
}

func TestVariantesUC(t *testing.T) {
	for uc, quer := range map[string][]string{
		"295973404569":     {"2.959.734.045-69"},
		"2.959.734.045-69": {"295973404569"},
		"603104002":        {"0000603104002"},
		"0000603104002":    {"603104002"},
		"524456774":        {"5/2445677-4"},
		"000049274900210":  {"0000492749002-10"},
	} {
		vs := "|" + strings.Join(variantesUC(uc), "|") + "|"
		for _, q := range quer {
			if !strings.Contains(vs, "|"+q+"|") {
				t.Errorf("%s: falta a forma %s em %s", uc, q, vs)
			}
		}
	}
}

func TestRefFaturaClaro(t *testing.T) {
	casos := []struct{ mes, arq, js, ref, venc string }{
		// vencimento gravado como mês: vale a leitura
		{"13/09/2026", "202608210305_639228783368563886_8142173.pdf", `{"medicao":{"leit_atual":"18/08/2026"},"documento":{"emissao":"20/08/2026","vencimento":"13/09/2026"}}`, "2026-08", "13/09/2026"},
		{"15/11/2026", "202611161819_6_8494979.pdf", `{"medicao":{"leit_atual":"31/10/2026"},"documento":{"vencimento":"15/11/2026"}}`, "2026-10", "15/11/2026"},
		{"13/09/2026", "202608210305_1_2.pdf", ``, "2026-08", "13/09/2026"},
		{"10/2026", "202610220300_1_2.pdf", `{}`, "2026-10", ""},
		{"OUT/2026", "202610220300_1_2.pdf", `{}`, "2026-10", ""},
		{"09/2022", "202610220300_1_2.pdf", `{"documento":{"emissao":"20/10/2026"}}`, "2026-10", ""}, // mês lido errado
		{"", "202608030931_1_2.pdf", ``, "2026-08", ""},
		{"", "", ``, "", ""},
	}
	for _, c := range casos {
		if r, v := refFaturaClaro(c.mes, c.arq, c.js); r != c.ref || v != c.venc {
			t.Errorf("%q/%q → %q %q; quero %q %q", c.mes, c.arq, r, v, c.ref, c.venc)
		}
	}
}

func TestEscolherFaturas(t *testing.T) {
	novas := func() []fatAchada {
		return []fatAchada{{ref: "2026-10", venc: "15/11/2026"}, {ref: "2026-06", venc: "15/07/2026"}, {ref: "2026-05", venc: "15/06/2026"}}
	}
	sel, fr := escolherFaturas(novas(), map[string]string{"meses": "2026-08,2026-09,2026-10"}, "1")
	if len(sel) != 1 || !strings.Contains(fr, "08/2026, 09/2026") || !strings.Contains(fr, "05/2026 a 06/2026, 10/2026") {
		t.Errorf("sel=%v frase=%q", sel, fr)
	}
	sel, _ = escolherFaturas(novas(), map[string]string{"meses": "2026-07"}, "1")
	if len(sel) != 1 || sel[0].ref != "2026-06" || sel[0].obs != "vence em 07/2026" {
		t.Errorf("devia trazer a que vence no mês: %v", sel)
	}
	sel, _ = escolherFaturas(novas(), map[string]string{"ultimas": "2"}, "1")
	if len(sel) != 2 || sel[0].ref != "2026-10" {
		t.Errorf("últimas: %v", sel)
	}
	if sel, fr = escolherFaturas(nil, map[string]string{}, "999"); len(sel) != 0 || !strings.Contains(fr, "Não há fatura") {
		t.Errorf("vazio: %v %q", sel, fr)
	}
}

// Correção/resposta de um pedido de LEITURA nunca vira alteração de dado (#87: "Sure eu preciso das
// faturas em PDF" sobrescreveu a concessionária do processo 16533).
func TestReinterpretarLeituraNuncaEscreve(t *testing.T) {
	pedido := "Relatório das faturas da Unidade Consumidora 39878984 da concessionária Equatorial Ma, referente ao período de 10/2024 a 04/2025.\n[Texto original do usuário] . Sure, preciso que acha as faturas de 10/2024 a 04/2025 da Unidade Consumidora 39878984 (Equatorial Ma)"
	a := ReinterpretarLeitura(nil, pedido, "Sure eu preciso das faturas em PDF")
	if a == nil || a.Relatorio != relFaturasUC || a.Params["ucs"] != "39878984" {
		t.Fatalf("#87: quero faturas da 39878984, veio %+v", a)
	}
	if a := ReinterpretarLeitura(nil, "status do processo 16533", "concessionária: Enel"); a != nil {
		t.Fatalf("correção de consulta virou ação: %+v", a)
	}
	// a correção traz o pedido inteiro: vale ela, sem os meses do pedido antigo
	a = ReinterpretarLeitura(nil, "faturas de 10/2026 da unidade 11111111", "quero a fatura de 11/2026 da unidade 22222222")
	if a == nil || a.Params["ucs"] != "22222222" || a.Params["meses"] != "2026-11" {
		t.Fatalf("correção completa: %+v", a)
	}
}

func TestEdicaoSemVerboNaoAltera(t *testing.T) {
	if p, ok := interpretar("faturas UC 39878984 concessionária [Correção de Fulana]: preciso das faturas em PDF"); ok && p.op == "editar_processo" {
		t.Fatalf("frase sem comando de alteração virou edição: %+v", p)
	}
	if p, ok := interpretar("a distribuidora do processo 16533: preciso dos pdf"); ok {
		t.Fatalf("sem verbo de alteração não pode editar: %+v", p)
	}
	if p, ok := interpretar("alterar a concessionária do processo 16533 para EQUATORIAL MAR"); !ok || p.valorTxt != "EQUATORIAL MAR" {
		t.Fatalf("edição legítima deixou de funcionar: %+v ok=%v", p, ok)
	}
}
