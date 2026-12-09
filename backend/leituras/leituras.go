// Package leituras conta as leituras do banco interrompidas no meio (rows.Err() != nil depois do laço).
// Antes de 09/12/2026 elas passavam em branco: o relatório saía incompleto e ninguém sabia. Cada uma vai para o
// log e é contada aqui; a rotina "leituras_banco" do painel de saúde (saude.ChecarLeituras) lê e zera a contagem
// de hora em hora. Pacote sem dependências para qualquer pacote poder usar (database, repositories, handlers…).
package leituras

import (
	"log"
	"sort"
	"sync"
)

var (
	mu      sync.Mutex
	porOnde = map[string]int{}
	ultimo  string
)

// Registrar anota uma leitura interrompida em "onde" (nome da função).
func Registrar(onde string, err error) {
	log.Printf("[banco] leitura interrompida em %s: %v", onde, err)
	mu.Lock()
	porOnde[onde]++
	ultimo = onde + ": " + err.Error()
	mu.Unlock()
}

// Lugar é quantas leituras falharam num lugar.
type Lugar struct {
	Onde string
	Qtd  int
}

// Coletar devolve as contagens desde a última coleta (mais frequentes primeiro) e o último erro, e zera.
func Coletar() (lugares []Lugar, total int, ultimoErro string) {
	mu.Lock()
	for k, v := range porOnde {
		lugares = append(lugares, Lugar{k, v})
		total += v
	}
	ultimoErro = ultimo
	porOnde = map[string]int{}
	ultimo = ""
	mu.Unlock()
	sort.Slice(lugares, func(i, j int) bool {
		if lugares[i].Qtd != lugares[j].Qtd {
			return lugares[i].Qtd > lugares[j].Qtd
		}
		return lugares[i].Onde < lugares[j].Onde
	})
	return lugares, total, ultimoErro
}
