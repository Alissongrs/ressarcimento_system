package handlers

// Aquecimento dos painéis da Auditoria de Faturas (09/12/2026).
// Energia, Acer e Usinas guardam o resultado em memória; depois de cada deploy o cache começa vazio e a
// primeira pessoa que abria a aba esperava o cálculo inteiro (Energia lê ~160 mil faturas). Agora o
// backend calcula os três ao subir, um depois do outro, para não pesar no banco de uma vez.

import (
	"database/sql"
	"log"
	"time"
)

// AquecerPaineis calcula os painéis que ainda não têm resultado. Seguro chamar mais de uma vez:
// pula o que já tem resultado ou já está calculando.
func AquecerPaineis() {
	db, err := usinasDB()
	if err != nil {
		log.Printf("[aquecer] banco indisponível: %v", err)
		return
	}
	ini := time.Now()
	aquecerEnergia(db)
	aquecerAcer(db)
	aquecerUsinas(db)
	log.Printf("[aquecer] painéis da Auditoria de Faturas prontos em %s", time.Since(ini).Round(time.Second))
}

func aquecerEnergia(db *sql.DB) {
	energiaMu.Lock()
	if energiaCache != nil || energiaCalculando {
		energiaMu.Unlock()
		return
	}
	energiaCalculando, energiaErro = true, ""
	ger := energiaGeracao
	energiaMu.Unlock()

	sel, _ := selecaoRegras(db, "energia")
	r, err := CalcularEnergia(db, sel)

	energiaMu.Lock()
	defer energiaMu.Unlock()
	energiaCalculando = false
	if ger != energiaGeracao {
		return
	}
	if err != nil {
		energiaErro = err.Error()
		log.Printf("[aquecer] energia: %v", err)
		return
	}
	energiaCache, energiaEm = r, time.Now()
}

func aquecerAcer(db *sql.DB) {
	acerPainelMu.Lock()
	if acerPainelCache != nil || acerPainelCalculando {
		acerPainelMu.Unlock()
		return
	}
	acerPainelCalculando, acerPainelErro = true, ""
	ger := acerPainelGeracao
	acerPainelMu.Unlock()

	sel, _ := selecaoRegras(db, "acer")
	r, err := CalcularAcerPainel(db, sel)

	acerPainelMu.Lock()
	defer acerPainelMu.Unlock()
	acerPainelCalculando = false
	if ger != acerPainelGeracao {
		return
	}
	if err != nil {
		acerPainelErro = err.Error()
		log.Printf("[aquecer] acer: %v", err)
		return
	}
	acerPainelCache, acerPainelEm = r, time.Now()
}

func aquecerUsinas(db *sql.DB) {
	usinasCacheMu.Lock()
	if usinasCache != nil || usinasAtualizando {
		usinasCacheMu.Unlock()
		return
	}
	usinasAtualizando = true
	ger := usinasGeracao
	usinasCacheMu.Unlock()

	r, err := calcularUsinas(db)

	usinasCacheMu.Lock()
	defer usinasCacheMu.Unlock()
	usinasAtualizando = false
	if err != nil {
		log.Printf("[aquecer] usinas: %v", err)
		return
	}
	if ger == usinasGeracao && usinasCache == nil {
		usinasCache, usinasCacheEm = r, time.Now()
	}
}
