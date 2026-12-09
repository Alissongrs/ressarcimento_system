package saude

import (
	"sync"
	"sync/atomic"
	"testing"
)

func TestProtegidoPulaEnquantoRoda(t *testing.T) {
	comecou := make(chan struct{})
	libera := make(chan struct{})
	var chamadas atomic.Int32
	pulosAntes := Pulos()["teste_pula"] // contador global: compara a diferença (go test -count=N)
	f := Protegido("teste_pula", func() {
		if chamadas.Add(1) == 1 {
			close(comecou)
			<-libera
		}
	})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { defer wg.Done(); f() }()
	<-comecou // a primeira está rodando
	f()       // deve pular sem bloquear
	f()
	close(libera)
	wg.Wait()
	if n := chamadas.Load(); n != 1 {
		t.Fatalf("chamadas = %d, esperado 1", n)
	}
	if p := Pulos()["teste_pula"] - pulosAntes; p != 2 {
		t.Fatalf("pulos = %d, esperado 2", p)
	}
	f() // terminou: volta a rodar
	if n := chamadas.Load(); n != 2 {
		t.Fatalf("depois de terminar, chamadas = %d, esperado 2", n)
	}
}

func TestProtegidoSeguraPanico(t *testing.T) {
	f := Protegido("teste_panico", func() { panic("boom") })
	f() // não pode propagar
	n := 0
	g := Protegido("teste_panico2", func() {
		n++
		if n == 1 {
			panic("primeira")
		}
	})
	g()
	g() // o "rodando" foi liberado depois do pânico
	if n != 2 {
		t.Fatalf("n = %d, esperado 2", n)
	}
}
