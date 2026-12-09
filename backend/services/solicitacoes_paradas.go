package services

// Pedidos do chat que precisam de atenção (09/12/2026). Os pedidos 40, 82 e 83 ficaram semanas em
// "preciso_confirmar" sem ninguém ver; esta lista junta, em um lugar só:
//   - parado: ainda não terminou (pendente, aprovado, executando, revisao, preciso_confirmar) há mais de 24h;
//   - erro: terminou com erro nos últimos 30 dias;
//   - reprovado: o solicitante marcou o resultado como errado (feedback 'rejeitado') nos últimos 30 dias.
// A tela Tarefas do sistema mostra a lista e uma rotina diária avisa os administradores.

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"ressarcimento-backend/leituras"
	"time"
)

// SolicitacaoParada é um pedido do chat que precisa de atenção.
type SolicitacaoParada struct {
	ID       int64     `json:"id"`
	Usuario  string    `json:"usuario"`
	Mensagem string    `json:"mensagem"`
	Status   string    `json:"status"`
	Motivo   string    `json:"motivo"` // parado | erro | reprovado
	CriadoEm time.Time `json:"criado_em"`
	Horas    int64     `json:"horas"` // horas desde a criação
}

const sqlSolicitacoesParadas = `
SELECT id, COALESCE(usuario_nome,''), LEFT(COALESCE(mensagem,''), 300), COALESCE(status,''),
       CASE WHEN status = 'erro' THEN 'erro'
            WHEN feedback_solicitante = 'rejeitado' THEN 'reprovado'
            ELSE 'parado' END,
       criado_em, TIMESTAMPDIFF(HOUR, criado_em, NOW())
  FROM FT_SOLICITACOES
 WHERE (status IN ('pendente','aprovado','executando','revisao','preciso_confirmar')
        AND criado_em < NOW() - INTERVAL 24 HOUR)
    OR (status = 'erro' AND criado_em >= NOW() - INTERVAL 30 DAY)
    OR (feedback_solicitante = 'rejeitado' AND feedback_em >= NOW() - INTERVAL 30 DAY)
 ORDER BY criado_em
 LIMIT 300`

// ListarSolicitacoesParadas devolve os pedidos que precisam de atenção, do mais antigo para o mais novo.
func ListarSolicitacoesParadas(ctx context.Context, db *sql.DB) ([]SolicitacaoParada, error) {
	rows, err := db.QueryContext(ctx, sqlSolicitacoesParadas)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SolicitacaoParada{}
	for rows.Next() {
		var s SolicitacaoParada
		if err := rows.Scan(&s.ID, &s.Usuario, &s.Mensagem, &s.Status, &s.Motivo, &s.CriadoEm, &s.Horas); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// ResumoParadas conta os pedidos por motivo ("3 parados há mais de 24h, 1 com erro").
func ResumoParadas(lista []SolicitacaoParada) string {
	n := map[string]int{}
	for _, s := range lista {
		n[s.Motivo]++
	}
	partes := []string{}
	if n["parado"] > 0 {
		partes = append(partes, fmt.Sprintf("%d parado(s) há mais de 24h", n["parado"]))
	}
	if n["erro"] > 0 {
		partes = append(partes, fmt.Sprintf("%d com erro", n["erro"]))
	}
	if n["reprovado"] > 0 {
		partes = append(partes, fmt.Sprintf("%d reprovado(s) pelo solicitante", n["reprovado"]))
	}
	switch len(partes) {
	case 0:
		return ""
	case 1:
		return partes[0]
	case 2:
		return partes[0] + " e " + partes[1]
	}
	return partes[0] + ", " + partes[1] + " e " + partes[2]
}

// ChecarSolicitacoesParadas — rotina diária: se houver pedido do chat parado, com erro ou reprovado,
// avisa os administradores uma vez por dia na tela (FT_ALERTAS, sem e-mail), apontando para Tarefas do sistema.
func ChecarSolicitacoesParadas() {
	db := getAppDB()
	if db == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	lista, err := ListarSolicitacoesParadas(ctx, db)
	if err != nil {
		log.Printf("[pedidos-parados] erro ao listar: %v", err)
		return
	}
	log.Printf("[pedidos-parados] %d pedido(s) precisam de atenção", len(lista))
	if len(lista) == 0 {
		return
	}
	rows, err := db.QueryContext(ctx, `SELECT id_usuario FROM DM_USUARIO WHERE perfil = 'admin' AND usuario_ativo = 1`)
	if err != nil {
		return
	}
	defer rows.Close()
	var admins []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			admins = append(admins, id)
		}
	}
	if err := rows.Err(); err != nil {
		leituras.Registrar("ChecarSolicitacoesParadas", err)
	}
	msg := "Pedidos do chat: " + ResumoParadas(lista) + ". Confira em Tarefas do sistema → Pedidos do chat."
	for _, uid := range admins {
		var n int
		_ = db.QueryRowContext(ctx, `SELECT COUNT(1) FROM FT_ALERTAS WHERE id_usuario = ? AND DATE(data_criacao) = CURRENT_DATE AND mensagem LIKE 'Pedidos do chat:%'`, uid).Scan(&n)
		if n > 0 {
			continue
		}
		_, _ = db.ExecContext(ctx, `INSERT INTO FT_ALERTAS (id_usuario, mensagem, lido, acknowledged, data_criacao, para_todos)
VALUES (?, ?, 0, 0, NOW(), 0)`, uid, msg)
	}
}
