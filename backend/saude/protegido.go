package saude

// Proteção das tarefas do agendador (09/12/2026).
// - Uma execução por vez: se a anterior ainda roda, esta rodada é pulada (não enfileira; o modo
//   singleton do gocron v1 enfileira e uma tarefa travada empilharia chamadas).
// - Pânico não derruba o backend: vira log + execução com erro no painel de saúde.

import (
	"fmt"
	"log"
	"runtime/debug"
	"sync"
	"sync/atomic"
)

var (
	pulosMu sync.Mutex
	pulos   = map[string]int{}
)

// Protegido embrulha uma tarefa do agendador (ver comentário do arquivo).
func Protegido(nome string, fn func()) func() {
	var rodando atomic.Bool
	return func() {
		if !rodando.CompareAndSwap(false, true) {
			pulosMu.Lock()
			pulos[nome]++
			n := pulos[nome]
			pulosMu.Unlock()
			log.Printf("[agenda] %s ainda rodando; rodada pulada (%d no total)", nome, n)
			return
		}
		defer rodando.Store(false)
		defer func() {
			if r := recover(); r != nil {
				RegistrarPanico(nome, r)
			}
		}()
		fn()
	}
}

// RegistrarPanico grava o pânico de uma tarefa no log (com a pilha) e como execução com erro.
func RegistrarPanico(nome string, r any) {
	err := fmt.Errorf("pânico: %v", r)
	log.Printf("[agenda] %s: %v\n%s", nome, err, debug.Stack())
	id := Inicio(nome, "")
	Fim(id, err, "")
}

// Pulos devolve quantas rodadas de cada tarefa foram puladas por ainda estarem rodando.
func Pulos() map[string]int {
	pulosMu.Lock()
	defer pulosMu.Unlock()
	out := make(map[string]int, len(pulos))
	for k, v := range pulos {
		out[k] = v
	}
	return out
}
