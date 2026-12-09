// TEMPORÁRIO (28/11/2026) — roda o motor F01–F05 + regras da base Energia sobre a amostra, comparando a
// extração de PRODUÇÃO (FDE) com a da CÓPIA. Somente leitura: numa ÚNICA conexão cria uma tabela TEMPORARY com o
// nome FATURA_DADOS_EXTRAIDOS (sombra só desta sessão, some ao fechar) com o histórico das UCs da amostra; no modo
// "agora" as faturas da amostra vêm da COPIA. Nenhuma tabela real é alterada.
//
//	go run ./cmd/zz_fichas_copia_tmp -ids 1,2,3 -saida out.json
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/joho/godotenv"

	"ressarcimento-backend/database"
	"ressarcimento-backend/handlers"
)

var regras = []string{"F28", "F41", "F42", "F58", "F51", "F16", "F18", "F20", "F23", "F29", "F44", "F46", "F45", "F56",
	"F10", "F11", "F19", "F21", "F24", "F26", "F31", "F32", "F43", "F13", "F14", "F15", "F17", "F27", "F35", "F36", "F52",
	"F53", "F54", "F55", "F22", "F48", "F49", "F06", "F07", "F08", "F33", "F34", "F57"}

type itemPlano struct {
	ID    int64  `json:"id"`
	Campo string `json:"campo"`
	Novo  any    `json:"novo"`
}

var plano []itemPlano

type res struct {
	Motor   []string          `json:"motor"`
	MotorDt []string          `json:"motor_detalhe"`
	Achados []handlers.Achado `json:"achados"`
}

func colunas(db *sql.DB, t string) []string {
	rows, err := db.Query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION`, t)
	if err != nil {
		log.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var c string
		_ = rows.Scan(&c)
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		log.Printf("[banco] leitura interrompida em colunas: %v", err)
	}
	return out
}

func rodar(db *sql.DB, ids []string, agora bool) map[string]res {
	ctx := context.Background()
	ph := "?" + strings.Repeat(",?", len(ids)-1)
	args := make([]any, len(ids))
	for i, v := range ids {
		args[i] = v
	}
	must := func(q string, a ...any) {
		if _, err := db.ExecContext(ctx, q, a...); err != nil {
			log.Fatalf("%v\n%s", err, q[:min(len(q), 300)])
		}
	}
	must(`DROP TEMPORARY TABLE IF EXISTS FATURA_DADOS_EXTRAIDOS`)
	// histórico das UCs da amostra (mesma chave do motor: codigo_uc / numero_instalacao) — da tabela REAL
	must(`CREATE TEMPORARY TABLE zz_ucs AS SELECT DISTINCT codigo_uc FROM FATURA_DADOS_EXTRAIDOS WHERE id IN (`+ph+`) AND codigo_uc<>''`, args...)
	must(`CREATE TEMPORARY TABLE zz_ins AS SELECT DISTINCT numero_instalacao FROM FATURA_DADOS_EXTRAIDOS WHERE id IN (`+ph+`) AND LENGTH(numero_instalacao)>=5`, args...)
	must(`CREATE TEMPORARY TABLE zz_hist AS SELECT f.* FROM FATURA_DADOS_EXTRAIDOS f WHERE f.id IN (`+ph+`)
	      OR f.codigo_uc IN (SELECT codigo_uc FROM zz_ucs)
	      OR f.numero_instalacao IN (SELECT numero_instalacao FROM zz_ins)`, args...)
	if agora {
		// aplica SÓ o plano de gravação (bloco A [+ B]) na sombra: o que iria de fato para a FDE
		for _, p := range plano {
			must("UPDATE zz_hist SET `"+p.Campo+"` = ? WHERE id = ?", p.Novo, p.ID)
		}
	}
	must(`CREATE TEMPORARY TABLE FATURA_DADOS_EXTRAIDOS AS SELECT * FROM zz_hist`)
	must(`DROP TEMPORARY TABLE zz_hist`)
	must(`DROP TEMPORARY TABLE zz_ucs`)
	must(`DROP TEMPORARY TABLE zz_ins`)

	out := map[string]res{}
	ucs, insts := []string{}, []string{}
	rows, err := db.Query(`SELECT DISTINCT COALESCE(codigo_uc,''), COALESCE(numero_instalacao,'') FROM FATURA_DADOS_EXTRAIDOS WHERE id IN (`+ph+`)`, args...)
	if err != nil {
		log.Fatal(err)
	}
	for rows.Next() {
		var u, i string
		_ = rows.Scan(&u, &i)
		if strings.TrimSpace(u) != "" {
			ucs = append(ucs, u)
		}
		if len(strings.TrimSpace(i)) >= 5 {
			insts = append(insts, i)
		}
	}
	if err := rows.Err(); err != nil {
		log.Printf("[banco] leitura interrompida em rodar: %v", err)
	}
	rows.Close()
	set := map[string]bool{}
	for _, v := range ids {
		set[v] = true
	}
	m, err := handlers.MotorApontamentosUCs(db, ucs, insts)
	if err != nil {
		log.Fatal(err)
	}
	for id, r := range m {
		k := fmt.Sprint(id)
		if set[k] {
			x := out[k]
			x.Motor, x.MotorDt = r.FichasAplicadas, r.Detalhamento
			out[k] = x
		}
	}
	sel := map[string]bool{}
	for _, c := range regras {
		sel[c] = true
	}
	ach, _, err := handlers.AplicarRegrasEnergia(db, sel)
	if err != nil {
		log.Fatal(err)
	}
	for id, a := range ach {
		if set[id] {
			x := out[id]
			x.Achados = a
			out[id] = x
		}
	}
	must(`DROP TEMPORARY TABLE FATURA_DADOS_EXTRAIDOS`)
	return out
}

func main() {
	idsF := flag.String("ids", "", "ids FDE separados por vírgula (vazio = os do plano)")
	planoF := flag.String("plano", "", "plano.json (blocos A e B)")
	comB := flag.Bool("b", false, "inclui o bloco B (zero não impresso → vazio)")
	saida := flag.String("saida", "", "json de saída")
	flag.Parse()
	for _, p := range []string{".env", filepath.Join("backend", ".env")} {
		if godotenv.Load(p) == nil {
			break
		}
	}
	database.InitDBs()
	db := database.DB_App
	if db == nil {
		log.Fatal("DB_App nil")
	}
	// UMA conexão: a tabela TEMPORARY só existe nela e é ela que sombreia a FDE para o motor
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(0)
	var pl struct{ A, B []itemPlano }
	raw, err := os.ReadFile(*planoF)
	if err != nil {
		log.Fatal(err)
	}
	if err := json.Unmarshal(raw, &pl); err != nil {
		log.Fatal(err)
	}
	plano = pl.A
	if *comB {
		plano = append(plano, pl.B...)
	}
	var ids []string
	if *idsF != "" {
		ids = strings.Split(*idsF, ",")
	} else {
		visto := map[int64]bool{}
		for _, p := range append(append([]itemPlano{}, pl.A...), pl.B...) {
			if !visto[p.ID] {
				visto[p.ID] = true
				ids = append(ids, fmt.Sprint(p.ID))
			}
		}
	}
	antes := rodar(db, ids, false)
	agora := rodar(db, ids, true)
	sort.Strings(ids)
	b, _ := json.MarshalIndent(map[string]any{"antes": antes, "agora": agora}, "", " ")
	if *saida != "" {
		_ = os.WriteFile(*saida, b, 0o644)
	}
	na, ng := 0, 0
	for _, id := range ids {
		a, g := antes[id], agora[id]
		if len(a.Motor)+len(a.Achados) > 0 {
			na++
		}
		if len(g.Motor)+len(g.Achados) > 0 {
			ng++
		}
	}
	fmt.Printf("faturas: %d | com apontamento: antes(FDE)=%d agora(COPIA)=%d\n", len(ids), na, ng)
}
