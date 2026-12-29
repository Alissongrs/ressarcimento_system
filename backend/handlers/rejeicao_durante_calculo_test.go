package handlers

import (
	"database/sql"
	"testing"
)

// Rejeição feita com o recálculo em curso: o resultado novo, montado antes dela, não pode trazer a fatura de volta.
func TestRejeicaoDuranteRecalculo(t *testing.T) {
	lista := func() *energiaResultado {
		return &energiaResultado{Apontamentos: []EnergiaApontamento{
			{ID: "1", Fichas: []string{"F05"}, Motor: []string{"F05"}},
			{ID: "2", Fichas: []string{"F01", "F02"}, Motor: []string{"F01", "F02"}},
			{ID: "3", Fichas: []string{"F02"}, Motor: []string{"F02"}},
		}}
	}
	energiaMu.Lock()
	c0, k0, d0 := energiaCache, energiaCalculando, energiaDurante
	energiaCache, energiaCalculando, energiaDurante = lista(), true, nil
	energiaMu.Unlock()
	defer func() {
		energiaMu.Lock()
		energiaCache, energiaCalculando, energiaDurante = c0, k0, d0
		energiaMu.Unlock()
	}()

	energiaAplicarRejeicao("1", sql.NullString{String: "F05", Valid: true}, "analista")
	energiaAplicarRejeicao("2", sql.NullString{String: "F01", Valid: true}, "analista")
	novo := lista()
	reaplicarRejeicoes(novo, energiaDurante)
	for nome, r := range map[string]*energiaResultado{"em uso": energiaCache, "recalculado": novo} {
		if len(r.Apontamentos) != 2 || r.Apontamentos[0].ID != "2" || r.Apontamentos[1].ID != "3" {
			t.Fatalf("%s: a fatura rejeitada voltou: %+v", nome, r.Apontamentos)
		}
		if f := r.Apontamentos[0].Fichas; len(f) != 1 || f[0] != "F02" {
			t.Fatalf("%s: fichas da 2 = %v, esperado só F02", nome, f)
		}
	}

	energiaCalculando, energiaDurante = false, nil
	energiaAplicarRejeicao("3", sql.NullString{}, "analista")
	if len(energiaDurante) != 0 {
		t.Fatal("sem recálculo em curso não há o que guardar")
	}
}
