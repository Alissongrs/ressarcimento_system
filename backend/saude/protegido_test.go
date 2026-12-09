package saude

import (
	"sync"
	"testing"
	"time"
)

func TestProtegidoPulaEnquantoRoda(t *testing.T) {
	libera := make(chan struct{})
	var mu sync.Mutex
	chamadas := 0
	f := Protegido("teste_pula", func() {
		mu.Lock()
		chamadas++
		mu.Unlock()
		<-libera
	})
	go f()
	time.Sleep(50 * time.Millisecond)
	f() // a primeira ainda roda: deve pular sem bloquear
	f()
	close(libera)
	time.Sleep(50 * time.Millisecond)
	if chamadas != 1 {
		t.Fatalf("chamadas = %d, esperado 1", chamadas)
	}
	if Pulos()["teste_pula"] != 2 {
		t.Fatalf("pulos = %d, esperado 2", Pulos()["teste_pula"])
	}
	f() // terminou: volta a rodar
	if chamadas != 2 {
		t.Fatalf("depois de terminar, chamadas = %d, esperado 2", chamadas)
	}
}

func TestProtegidoSegurasPanico(t *testing.T) {
	f := Protegido("teste_panico", func() { panic("boom") })
	f() // não pode propagar
	ok := false
	Protegido("teste_panico", func() { ok = true })()
	if !ok {
		t.Fatal("tarefa seguinte não rodou")
	}
	// a mesma tarefa roda de novo depois do pânico (o "rodando" foi liberado)
	n := 0
	g := Protegido("teste_panico2", func() {
		n++
		if n == 1 {
			panic("primeira")
		}
	})
	g()
	g()
	if n != 2 {
		t.Fatalf("n = %d, esperado 2", n)
	}
}
