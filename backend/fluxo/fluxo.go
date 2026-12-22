// Package fluxo é a fonte ÚNICA das regras de movimentação de processo (22/12/2026).
// Antes a matriz vivia só na tela (MovimentarModal.jsx) e o servidor conferia apenas a
// adjacência: chat e integrações gravavam estados que a tela não deixa. Agora:
//   - o servidor impõe Validar em todo caminho de movimentação (tela, chat, rota antiga);
//   - a tela recebe a matriz por GET /dimensoes (Regras()), sem cópia própria.
//
// Etapa×instância fora da matriz é AVISO, não bloqueio: a equipe usa (ex.: Ouvidoria da
// COPASA ainda em Reclamação; contestação feita na própria Distribuidora).
package fluxo

import "fmt"

const (
	Reclamacao   = 1
	Contestacao  = 2
	Conciliacao  = 3
	Faturamento  = 4
	Repasse      = 5
	Encerramento = 6

	StatusEncerrado = 7
	Deferido        = 1
)

var nomeEtapa = map[int]string{1: "Reclamação", 2: "Contestação", 3: "Conciliação", 4: "Faturamento", 5: "Repasse", 6: "Encerramento"}

// Erro é uma recusa por regra: Codigo para a API, Msg para a pessoa.
type Erro struct{ Codigo, Msg string }

func (e *Erro) Error() string { return e.Msg }

func recusa(cod, f string, a ...any) *Erro { return &Erro{cod, fmt.Sprintf(f, a...)} }

// Combinacao: etapas sugeridas e status de cada uma, na ordem em que a tela oferece.
type Combinacao struct {
	Etapas         []int         `json:"etapas"`
	StatusPorEtapa map[int][]int `json:"status_por_etapa"`
}

var (
	preRecl  = []int{3, 1, 4}
	preCont  = []int{2, 3, 1, 4}
	conc     = []int{2, 3, 1, 4, 8, 9} // 8 = depósito bancário, 9 = compensação em fatura
	pre      = Combinacao{[]int{Contestacao}, map[int][]int{Contestacao: preCont}}
	deferida = Combinacao{[]int{Contestacao, Conciliacao}, map[int][]int{Contestacao: preCont, Conciliacao: conc}}

	// chave "aprovação:instância" (aprovação "null" = pré-deferimento)
	combinacoes = map[string]Combinacao{
		"null:1": {[]int{Reclamacao}, map[int][]int{Reclamacao: preRecl}},
		"null:2": pre, "null:3": pre, "null:4": pre,
		"1:1": deferida, "1:2": deferida, "1:3": deferida,
		"1:4": pre, // SMA deferida: sem Conciliação, precisa trocar a instância antes
	}
	statusDaEtapa = map[int][]int{Faturamento: {2, 3}, Repasse: {3}, Encerramento: {StatusEncerrado}}
)

// Regras é o que a tela recebe.
func Regras() map[string]any {
	return map[string]any{"combinacoes": combinacoes, "status_da_etapa": statusDaEtapa}
}

// Estado de um processo; ponteiro nulo = não se aplica.
type Estado struct {
	Etapa, Status        int
	Instancia, Aprovacao *int
}

func val(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

func (e Estado) igual(o Estado) bool {
	return e.Etapa == o.Etapa && e.Status == o.Status && val(e.Instancia) == val(o.Instancia) && val(e.Aprovacao) == val(o.Aprovacao)
}

// Ajustar aplica o que a tela preenche sozinha: Conciliação/Faturamento/Repasse são sempre
// Deferido, Reclamação/Contestação nunca, e depois do deferimento não há instância.
// Só mexe quando algo muda: comentário no mesmo estado fica como está.
func Ajustar(atual, novo Estado) Estado {
	if atual.igual(novo) {
		return novo
	}
	switch novo.Etapa {
	case Conciliacao, Faturamento, Repasse:
		d := Deferido
		novo.Aprovacao = &d
	case Reclamacao, Contestacao:
		if val(novo.Aprovacao) == Deferido {
			novo.Aprovacao = nil
		}
	}
	if novo.Etapa >= Faturamento {
		novo.Instancia = nil
	}
	return novo
}

// StatusPermitidos na etapa/instância.
func StatusPermitidos(etapa int, instancia *int) []int {
	if s, ok := statusDaEtapa[etapa]; ok {
		return s
	}
	switch {
	case etapa == Conciliacao:
		return conc
	case etapa == Reclamacao && val(instancia) == 1:
		return preRecl
	}
	return preCont
}

func contem(l []int, v int) bool {
	for _, x := range l {
		if x == v {
			return true
		}
	}
	return false
}

// StatusInicial mantém o status atual se ele vale na etapa; senão, o primeiro permitido.
func StatusInicial(etapa int, instancia *int, atual int) int {
	l := StatusPermitidos(etapa, instancia)
	if contem(l, atual) {
		return atual
	}
	return l[0]
}

// ValidarEtapa: só etapa vizinha; Conciliação sempre acessível; Encerramento a qualquer
// momento, com aprovação, e sem volta.
func ValidarEtapa(atual, alvo int, aprovacao *int) *Erro {
	switch {
	case nomeEtapa[alvo] == "":
		return recusa("ETAPA_INVALIDA", "etapa %d não existe", alvo)
	case atual == Encerramento && alvo != Encerramento:
		return recusa("ETAPA_TERMINAL", "o processo já está em Encerramento e não pode ser movimentado")
	case alvo == Encerramento:
		if val(aprovacao) == 0 {
			return recusa("APROVACAO_OBRIGATORIA", "para encerrar, diga se foi Deferido ou Indeferido")
		}
	case alvo == Conciliacao:
	case atual >= Reclamacao && (alvo-atual > 1 || atual-alvo > 1):
		return recusa("ETAPA_INVALIDA", "não é permitido pular etapas (de %s para %s): mova uma etapa por vez", nomeEtapa[atual], nomeEtapa[alvo])
	}
	return nil
}

// Validar confere a movimentação já ajustada. Estado igual ao atual (só comentário) sempre
// passa: há processos antigos com combinação que hoje não se cria.
func Validar(atual, novo Estado) *Erro {
	if atual.igual(novo) {
		return nil
	}
	if e := ValidarEtapa(atual.Etapa, novo.Etapa, novo.Aprovacao); e != nil {
		return e
	}
	if novo.Etapa <= Conciliacao && val(novo.Instancia) == 0 {
		return recusa("INSTANCIA_OBRIGATORIA", "%s exige a instância (Distribuidora, Ouvidoria, ANEEL ou SMA)", nomeEtapa[novo.Etapa])
	}
	if novo.Etapa == Conciliacao && val(novo.Instancia) == 4 {
		return recusa("INSTANCIA_INVALIDA", "deferimento em SMA: troque primeiro a instância para seguir à Conciliação")
	}
	if !contem(StatusPermitidos(novo.Etapa, novo.Instancia), novo.Status) {
		return recusa("STATUS_INVALIDO", "o status escolhido não vale na etapa %s", nomeEtapa[novo.Etapa])
	}
	return nil
}
