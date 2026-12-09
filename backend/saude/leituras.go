package saude

import (
	"errors"
	"fmt"
	"strings"

	"ressarcimento-backend/leituras"
)

// ChecarLeituras — rotina de hora em hora (09/12/2026): grava uma execução "leituras_banco" no painel de saúde.
// Fica OK se nenhuma leitura do banco foi interrompida na última hora; senão fica com ERRO e o resumo diz onde
// (as 235+ checagens de rows.Err() do backend contam em leituras.Registrar). O aviso de problema do painel cobre o resto.
func ChecarLeituras() {
	lugares, total, ultimo := leituras.Coletar()
	id := Inicio("leituras_banco", "")
	if total == 0 {
		Fim(id, nil, "nenhuma leitura do banco interrompida na última hora")
		return
	}
	Fim(id, errors.New("leitura do banco interrompida"), ResumoLeituras(lugares, total, ultimo))
}

// ResumoLeituras: "3 leitura(s) do banco interrompida(s) na última hora — ListarProcessos (2), GetDimensoes (1). Último: …"
func ResumoLeituras(lugares []leituras.Lugar, total int, ultimo string) string {
	partes := []string{}
	for i, l := range lugares {
		if i == 5 {
			partes = append(partes, fmt.Sprintf("+%d lugar(es)", len(lugares)-5))
			break
		}
		partes = append(partes, fmt.Sprintf("%s (%d)", l.Onde, l.Qtd))
	}
	s := fmt.Sprintf("%d leitura(s) do banco interrompida(s) na última hora — %s", total, strings.Join(partes, ", "))
	if ultimo != "" {
		s += ". Último: " + ultimo
	}
	return s
}
