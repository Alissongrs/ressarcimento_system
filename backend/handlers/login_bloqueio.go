package handlers

// Bloqueio de login por conta (09/12/2026).
// O limite por endereço (AuthRateLimit: 30 tentativas / 5 min por IP) não impede quem troca de endereço
// de testar senhas de UMA pessoa. Aqui: 5 senhas erradas para o mesmo e-mail em 15 min bloqueiam esse
// e-mail por 15 min. E-mail inexistente conta igual (a resposta não revela se a conta existe).
// Em memória: o backend roda numa instância; reiniciar zera os contadores (aceitável).

import (
	"strings"
	"sync"
	"time"
)

const (
	loginMaxFalhas = 5
	loginJanela    = 15 * time.Minute
	loginBloqueio  = 15 * time.Minute
	loginMaxChaves = 20000 // teto de memória: acima disso, limpa o que já venceu
)

type tentativasLogin struct {
	falhas       []time.Time
	bloqueadoAte time.Time
}

var (
	loginMu   sync.Mutex
	loginTent = map[string]*tentativasLogin{}
)

func chaveLogin(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

// loginBloqueado diz se o e-mail está bloqueado agora e até quando.
func loginBloqueado(email string, agora time.Time) (time.Time, bool) {
	loginMu.Lock()
	defer loginMu.Unlock()
	t := loginTent[chaveLogin(email)]
	if t == nil || !agora.Before(t.bloqueadoAte) {
		return time.Time{}, false
	}
	return t.bloqueadoAte, true
}

// registrarFalhaLogin conta uma senha errada; devolve true quando esta falha causou o bloqueio.
func registrarFalhaLogin(email string, agora time.Time) bool {
	loginMu.Lock()
	defer loginMu.Unlock()
	if len(loginTent) > loginMaxChaves {
		limparLoginVencidos(agora)
	}
	k := chaveLogin(email)
	t := loginTent[k]
	if t == nil {
		t = &tentativasLogin{}
		loginTent[k] = t
	}
	recentes := t.falhas[:0]
	for _, f := range t.falhas {
		if agora.Sub(f) < loginJanela {
			recentes = append(recentes, f)
		}
	}
	t.falhas = append(recentes, agora)
	if len(t.falhas) >= loginMaxFalhas {
		t.bloqueadoAte = agora.Add(loginBloqueio)
		t.falhas = nil
		return true
	}
	return false
}

// limparFalhasLogin zera o contador depois de um login certo.
func limparFalhasLogin(email string) {
	loginMu.Lock()
	defer loginMu.Unlock()
	delete(loginTent, chaveLogin(email))
}

// limparLoginVencidos remove entradas sem bloqueio ativo nem falha recente (chamar com loginMu travado).
func limparLoginVencidos(agora time.Time) {
	for k, t := range loginTent {
		ativa := agora.Before(t.bloqueadoAte)
		for _, f := range t.falhas {
			if agora.Sub(f) < loginJanela {
				ativa = true
				break
			}
		}
		if !ativa {
			delete(loginTent, k)
		}
	}
}

// minutosRestantes arredonda para cima (para a mensagem ao usuário).
func minutosRestantes(ate, agora time.Time) int {
	m := int((ate.Sub(agora) + time.Minute - 1) / time.Minute)
	if m < 1 {
		m = 1
	}
	return m
}
