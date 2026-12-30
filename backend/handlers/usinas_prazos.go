package handlers

import (
	"database/sql"
	"log"
	"time"
)

// Prazos de conexão da usina (REN 1.000, arts. 64, 88 e 91), lidos dos contratos e conferidos com as
// faturas: tabela DM_USINAS_PRAZOS. É acompanhamento, não apontamento: sem a data provada da conclusão
// não há valor a cobrar.

// UsinaPrazo — um prazo de conexão acompanhado na usina. Datas em YYYY-MM-DD; vazio = não temos.
type UsinaPrazo struct {
	Situacao        string `json:"situacao"`
	Prazo           string `json:"prazo"`
	Inicio          string `json:"inicio,omitempty"`
	InicioEvento    string `json:"inicio_evento,omitempty"`
	Limite          string `json:"limite,omitempty"`
	ObraCadastro    string `json:"obra_cadastro,omitempty"` // cadastro da plataforma: pista, não prova
	PrimeiraLeitura string `json:"primeira_leitura,omitempty"`
	Conclusao       string `json:"conclusao,omitempty"`   // data provada em documento da distribuidora
	DiasDepois      *int   `json:"dias_depois,omitempty"` // do limite até a 1ª leitura; só obra e conexão
	Observacao      string `json:"observacao,omitempty"`
	FaltaProvar     string `json:"falta_provar,omitempty"`
	Documento       string `json:"documento"`
	DocumentoURL    string `json:"documento_url,omitempty"`
}

// diasDepoisDoLimite conta os dias do limite até a 1ª leitura. Só vale para obra e data de conexão:
// a leitura nada diz sobre o prazo de orçamento. nil quando falta uma data ou a leitura veio antes.
func diasDepoisDoLimite(etapa, limite, leitura string) *int {
	if etapa != "obra" && etapa != "conexao_prevista" {
		return nil
	}
	l, errL := time.Parse("2006-01-02", limite)
	p, errP := time.Parse("2006-01-02", leitura)
	if errL != nil || errP != nil || !p.After(l) {
		return nil
	}
	n := int(p.Sub(l).Hours() / 24)
	return &n
}

// prazosDaUsina devolve os prazos de conexão de uma usina (vazio se não houver ou se a consulta falhar).
func prazosDaUsina(db *sql.DB, idUsina int64) []UsinaPrazo {
	vazio := []UsinaPrazo{}
	rows, err := db.Query(`SELECT p.etapa, p.situacao, p.prazo_texto,
		COALESCE(DATE_FORMAT(p.data_inicio,'%Y-%m-%d'),''), COALESCE(p.inicio_evento,''),
		COALESCE(DATE_FORMAT(p.data_limite,'%Y-%m-%d'),''), COALESCE(DATE_FORMAT(p.data_obra_cadastro,'%Y-%m-%d'),''),
		COALESCE(DATE_FORMAT(p.data_primeira_leitura,'%Y-%m-%d'),''), COALESCE(DATE_FORMAT(p.data_conclusao,'%Y-%m-%d'),''),
		COALESCE(p.observacao,''), COALESCE(p.falta_provar,''), p.documento, COALESCE(d.url_download,'')
		FROM DM_USINAS_PRAZOS p
		LEFT JOIN DM_USINAS_DOCUMENTOS d ON d.id = p.id_documento AND d.id_usina = p.id_usina
		WHERE p.id_usina = ? ORDER BY p.data_inicio, p.id`, idUsina)
	if err != nil {
		log.Printf("[usinas] prazos de conexão da usina %d: %v", idUsina, err)
		return vazio
	}
	defer rows.Close()
	lista := []UsinaPrazo{}
	for rows.Next() {
		var p UsinaPrazo
		var etapa string
		if err := rows.Scan(&etapa, &p.Situacao, &p.Prazo, &p.Inicio, &p.InicioEvento, &p.Limite, &p.ObraCadastro,
			&p.PrimeiraLeitura, &p.Conclusao, &p.Observacao, &p.FaltaProvar, &p.Documento, &p.DocumentoURL); err != nil {
			log.Printf("[usinas] prazos de conexão da usina %d: %v", idUsina, err)
			return vazio
		}
		p.DiasDepois = diasDepoisDoLimite(etapa, p.Limite, p.PrimeiraLeitura)
		lista = append(lista, p)
	}
	if err := rows.Err(); err != nil {
		log.Printf("[usinas] prazos de conexão da usina %d: %v", idUsina, err)
		return vazio
	}
	return lista
}

// situacaoPrazoPorUsina — nome da usina (pasta das faturas ou nome do cadastro) → situação do prazo,
// para a lista. Falha na consulta não derruba a lista: ela sai sem a marca.
func situacaoPrazoPorUsina(db *sql.DB) map[string]string {
	out := map[string]string{}
	rows, err := db.Query(`SELECT u.nome, COALESCE(u.pasta_usina_thopen,''), p.situacao
		FROM DM_USINAS_PRAZOS p JOIN DM_USINAS u ON u.id_usina = p.id_usina ORDER BY p.id DESC`)
	if err != nil {
		log.Printf("[usinas] prazos de conexão na lista: %v", err)
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var nome, pasta, situacao string
		if rows.Scan(&nome, &pasta, &situacao) == nil {
			out[nome] = situacao
			if pasta != "" {
				out[pasta] = situacao
			}
		}
	}
	if err := rows.Err(); err != nil {
		log.Printf("[usinas] prazos de conexão na lista: %v", err)
	}
	return out
}
