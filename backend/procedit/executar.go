package procedit

import (
	"database/sql"
	"fmt"
	"log"
)

// StatusExecutando marca o relatório já reservado por alguém (backend ou executor do cron).
const StatusExecutando = "executando"

const (
	tetoLinhasAba  = 3000 // por aba; a lista da página Protocolos ANEEL passa de 1.200
	minutosPresoEm = 10
)

// RodarRelatorio executa o relatório e devolve (status, resultado) prontos para gravar.
func RodarRelatorio(db *sql.DB, a *Acao) (status, resultado string) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[relatorio] %s: %v", a.Relatorio, r)
			status, resultado = "erro", "falha ao gerar relatório"
		}
	}()
	tabs, resumo, err := RunRelatorioAbas(db, a.Relatorio, a.Params)
	if err != nil {
		return "erro", "falha ao gerar relatório: " + err.Error()
	}
	return "executado", FormatarResultado(tabs, resumo, tetoLinhasAba)
}

// ExecutarRelatorio reserva o pedido (aprovado → executando), roda e grava o resultado. O UPDATE
// condicional é a trava: quem chega em segundo recebe status "" e não faz nada. É chamada pelo
// backend assim que o pedido entra e pelo executor do cron, que fica como rede de segurança.
func ExecutarRelatorio(db *sql.DB, id int64, a *Acao) (string, error) {
	if a == nil || a.Op != "relatorio" {
		return "", fmt.Errorf("pedido %d não é relatório", id)
	}
	r, err := db.Exec(`UPDATE FT_SOLICITACOES SET status=? WHERE id=? AND status='aprovado' AND executado_em IS NULL`, StatusExecutando, id)
	if err != nil {
		return "", err
	}
	if n, err := r.RowsAffected(); err != nil || n == 0 {
		return "", err
	}
	status, resultado := RodarRelatorio(db, a)
	_, err = db.Exec(`UPDATE FT_SOLICITACOES SET status=?, resultado=?, executado_em=NOW() WHERE id=? AND status=?`,
		status, resultado, id, StatusExecutando)
	return status, err
}

// LiberarRelatoriosPresos devolve para a fila o relatório reservado por um backend que caiu no meio.
func LiberarRelatoriosPresos(db *sql.DB) {
	if _, err := db.Exec(`UPDATE FT_SOLICITACOES SET status='aprovado'
		WHERE status=? AND executado_em IS NULL AND aprovado_em < NOW() - INTERVAL ? MINUTE`, StatusExecutando, minutosPresoEm); err != nil {
		log.Printf("[relatorio] liberar presos: %v", err)
	}
}
