package v2

import (
	"database/sql"
	"testing"
)

// Card do cliente mostrava "tempo médio do comprovante: -48 dias" (08/12/2026): métrica impossível não aparece.
func TestMetricasPlausiveis(t *testing.T) {
	nf := func(f float64) sql.NullFloat64 { return sql.NullFloat64{Float64: f, Valid: true} }
	dias := []struct {
		in   sql.NullFloat64
		want interface{}
	}{
		{nf(-48), nil}, {nf(0), 0}, {nf(37), 37}, {nf(3650), 3650}, {nf(3651), nil}, {sql.NullFloat64{}, nil},
	}
	for _, c := range dias {
		if got := nullI(diasPlausivel(c.in)); got != c.want {
			t.Errorf("diasPlausivel(%v) = %v; queria %v", c.in, got, c.want)
		}
	}
	if got := nullF(valorPlausivel(nf(-10))); got != nil {
		t.Errorf("valor negativo deveria sumir, veio %v", got)
	}
	if got := nullF(valorPlausivel(nf(1234.5))); got != 1234.5 {
		t.Errorf("valor positivo deveria ficar, veio %v", got)
	}
}
