package leituras

import (
	"errors"
	"testing"
)

func TestRegistrarEColetar(t *testing.T) {
	Coletar() // zera o que outro teste deixou
	e := errors.New("conexão caiu")
	Registrar("ListarProcessos", e)
	Registrar("ListarProcessos", e)
	Registrar("GetDimensoes", e)
	l, total, ult := Coletar()
	if total != 3 || len(l) != 2 || l[0].Onde != "ListarProcessos" || l[0].Qtd != 2 || ult != "GetDimensoes: conexão caiu" {
		t.Fatalf("coleta errada: %+v total=%d ultimo=%q", l, total, ult)
	}
	if _, total, _ := Coletar(); total != 0 {
		t.Fatalf("depois de coletar deveria zerar, veio %d", total)
	}
}
