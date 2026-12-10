package handlers

import (
	"testing"
	"time"
)

func TestBloqueioLoginPorConta(t *testing.T) {
	email := "Teste.Bloqueio@Exemplo.com"
	defer limparFalhasLogin(email)
	t0 := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

	for i := 0; i < loginMaxFalhas-1; i++ {
		if registrarFalhaLogin(email, t0.Add(time.Duration(i)*time.Minute)) {
			t.Fatalf("bloqueou cedo, na falha %d", i+1)
		}
	}
	if _, b := loginBloqueado(email, t0.Add(5*time.Minute)); b {
		t.Fatal("bloqueado antes da 5ª falha")
	}
	if !registrarFalhaLogin(" teste.bloqueio@exemplo.com ", t0.Add(5*time.Minute)) { // mesma conta, outra grafia
		t.Fatal("5ª falha não bloqueou")
	}
	ate, b := loginBloqueado(email, t0.Add(6*time.Minute))
	if !b || !ate.Equal(t0.Add(5*time.Minute+loginBloqueio)) {
		t.Fatalf("bloqueio = %v até %v", b, ate)
	}
	if m := minutosRestantes(ate, t0.Add(6*time.Minute)); m != 14 {
		t.Fatalf("minutos restantes = %d, esperado 14", m)
	}
	if _, b := loginBloqueado(email, t0.Add(5*time.Minute+loginBloqueio)); b {
		t.Fatal("continua bloqueado depois do prazo")
	}
}

func TestFalhasAntigasNaoContam(t *testing.T) {
	email := "janela@exemplo.com"
	defer limparFalhasLogin(email)
	t0 := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	for i := 0; i < loginMaxFalhas-1; i++ {
		registrarFalhaLogin(email, t0)
	}
	// a 5ª vem depois da janela: as anteriores venceram
	if registrarFalhaLogin(email, t0.Add(loginJanela+time.Second)) {
		t.Fatal("falhas fora da janela contaram")
	}
}

func TestLoginCertoZeraContador(t *testing.T) {
	email := "zera@exemplo.com"
	t0 := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	for i := 0; i < loginMaxFalhas-1; i++ {
		registrarFalhaLogin(email, t0)
	}
	limparFalhasLogin(email)
	if registrarFalhaLogin(email, t0) {
		t.Fatal("contador não foi zerado pelo login certo")
	}
	limparFalhasLogin(email)
}
