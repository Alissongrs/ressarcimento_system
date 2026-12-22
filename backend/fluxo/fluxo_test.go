package fluxo

import "testing"

func p(v int) *int { return &v }

func TestValidar(t *testing.T) {
	casos := []struct {
		nome        string
		atual, novo Estado
		cod         string
	}{
		{"distribuidora em reclamação", Estado{1, 3, p(1), nil}, Estado{1, 4, p(1), nil}, ""},
		{"reclamação→contestação na ANEEL", Estado{1, 3, p(1), nil}, Estado{2, 2, p(3), nil}, ""},
		{"uso real: ouvidoria COPASA em reclamação", Estado{1, 3, p(1), nil}, Estado{1, 3, p(2), nil}, ""},
		{"uso real: contestação na distribuidora", Estado{1, 3, p(1), nil}, Estado{2, 3, p(1), nil}, ""},
		{"em elaboração não existe na reclamação da distribuidora", Estado{1, 3, p(1), nil}, Estado{1, 2, p(1), nil}, "STATUS_INVALIDO"},
		{"encerrado fora do encerramento", Estado{2, 3, p(3), nil}, Estado{2, 7, p(3), nil}, "STATUS_INVALIDO"},
		{"depósito só na conciliação", Estado{2, 3, p(3), nil}, Estado{2, 8, p(3), nil}, "STATUS_INVALIDO"},
		{"conciliação aguardando depósito", Estado{1, 3, p(1), nil}, Estado{3, 8, p(1), p(1)}, ""},
		{"conciliação na SMA", Estado{2, 3, p(4), nil}, Estado{3, 3, p(4), p(1)}, "INSTANCIA_INVALIDA"},
		{"sem instância", Estado{1, 3, p(1), nil}, Estado{2, 3, nil, nil}, "INSTANCIA_OBRIGATORIA"},
		{"pular etapa", Estado{1, 3, p(1), nil}, Estado{4, 2, nil, p(1)}, "ETAPA_INVALIDA"},
		{"voltar duas", Estado{5, 3, nil, p(1)}, Estado{2, 3, p(1), nil}, "ETAPA_INVALIDA"},
		{"faturamento", Estado{3, 3, p(1), p(1)}, Estado{4, 2, nil, p(1)}, ""},
		{"faturamento em análise", Estado{3, 3, p(1), p(1)}, Estado{4, 1, nil, p(1)}, "STATUS_INVALIDO"},
		{"encerrar sem aprovação", Estado{1, 3, p(1), nil}, Estado{6, 7, nil, nil}, "APROVACAO_OBRIGATORIA"},
		{"encerrar indeferido", Estado{1, 3, p(1), nil}, Estado{6, 7, nil, p(2)}, ""},
		{"reabrir", Estado{6, 7, nil, p(2)}, Estado{5, 3, nil, p(1)}, "ETAPA_TERMINAL"},
		{"só comentário em estado antigo", Estado{5, 1, nil, p(1)}, Estado{5, 1, nil, p(1)}, ""},
		{"etapa inexistente", Estado{6, 7, nil, p(2)}, Estado{9, 7, nil, p(2)}, "ETAPA_INVALIDA"},
	}
	for _, c := range casos {
		got := ""
		if e := Validar(c.atual, c.novo); e != nil {
			got = e.Codigo
		}
		if got != c.cod {
			t.Errorf("%s: %q, quero %q", c.nome, got, c.cod)
		}
	}
}

func TestAjustar(t *testing.T) {
	atual := Estado{3, 8, p(1), p(1)}
	n := Ajustar(atual, Estado{4, 2, p(1), nil})
	if n.Instancia != nil || val(n.Aprovacao) != Deferido {
		t.Errorf("faturamento: %+v", n)
	}
	if n = Ajustar(atual, Estado{2, 3, p(3), p(1)}); n.Aprovacao != nil {
		t.Error("contestação não fica Deferida")
	}
	velho := Estado{6, 7, p(1), p(2)}
	if n = Ajustar(velho, velho); val(n.Instancia) != 1 {
		t.Error("comentário não pode apagar a instância")
	}
}

// Todo status oferecido pela matriz tem de passar em Validar: tela e servidor não divergem.
func TestMatrizPassaNoServidor(t *testing.T) {
	for k, c := range combinacoes {
		inst := int(k[len(k)-1] - '0')
		for _, et := range c.Etapas {
			for _, st := range c.StatusPorEtapa[et] {
				novo := Ajustar(Estado{Etapa: et, Status: 99}, Estado{et, st, &inst, p(1)})
				if e := Validar(Estado{Etapa: et, Status: 99}, novo); e != nil {
					t.Errorf("%s etapa %d status %d: %v", k, et, st, e)
				}
			}
		}
	}
}

func TestStatusInicial(t *testing.T) {
	if StatusInicial(4, nil, 8) != 2 || StatusInicial(5, nil, 2) != 3 || StatusInicial(6, nil, 3) != 7 || StatusInicial(2, p(3), 3) != 3 {
		t.Error("status inicial diferente do da tela")
	}
}
