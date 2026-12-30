package handlers

// Tela de Usinas (usina-first): a lista de entrada mostra UMA linha por usina (UC) com a
// contagem de irregularidades (erro/alerta/oportunidade) detectadas pelo mesmo motor+regras
// da aba de Auditoria. Somente leitura; reusa o cache do motor (não recalcula a cada clique).

import (
	"database/sql"
	"net/http"
	"sort"
	"time"

	"github.com/gin-gonic/gin"
)

// valorErroUsina — mesmo cálculo da aba: achados ERRO + a parte não compensada do F02 (quando aponta).
func valorErroUsina(a UsinaApontamento) float64 {
	v := 0.0
	for _, x := range a.Achados {
		if x.Nivel == "ERRO" {
			v += x.Valor
		}
	}
	for _, f := range a.Fichas {
		if f == "F02" {
			v += a.EstimativaLiq
			break
		}
	}
	return v
}

// valorOportUsina — achados de OPORTUNIDADE (F65–F67): cobrança devida mas evitável (fora dos erros).
func valorOportUsina(a UsinaApontamento) float64 {
	v := 0.0
	for _, x := range a.Achados {
		if x.Nivel == "OPORTUNIDADE" {
			v += x.Valor
		}
	}
	return v
}

// usinasCacheGet — resultado do motor usando o cache (calcula na 1ª vez; recalcula por trás após o TTL).
func usinasCacheGet(db *sql.DB) (*usinasResultado, error) {
	usinasCacheMu.Lock()
	defer usinasCacheMu.Unlock()
	if usinasCache == nil {
		r, err := calcularUsinas(db)
		if err != nil {
			return nil, err
		}
		usinasCache, usinasCacheEm = r, time.Now()
		usinasGeracao++
	} else if time.Since(usinasCacheEm) > usinasTTL {
		recalcularUsinasAtras(db)
	}
	return usinasCache, nil
}

// UsinaResumo — uma usina (UC) na lista de entrada.
type UsinaResumo struct {
	Chave          string  `json:"chave"` // uc_chave — identidade da usina na auditoria
	Usina          string  `json:"usina"`
	Titular        string  `json:"titular"`
	Distribuidora  string  `json:"distribuidora"`
	UC             string  `json:"uc"`
	NFaturas       int     `json:"n_faturas"`
	PrimeiraFatura string  `json:"primeira_fatura"` // mes_referencia mais antigo (YYYY-MM)
	UltimaFatura   string  `json:"ultima_fatura"`
	NErro          int     `json:"n_erro"`
	NAlerta        int     `json:"n_alerta"`
	NOport         int     `json:"n_oportunidade"`
	ValorErros     float64 `json:"valor_erros"`
	ValorOport     float64 `json:"valor_oportunidade"`

	// Apontamento de ciclo (saldo na 1ª fatura / faturou antes de ligar) — ver usinas_ciclo.go.
	AlertaCiclo string `json:"alerta_ciclo,omitempty"` // "saldo_sem_geracao" | "fatura_antes_ligacao" | ""
	TextoCiclo  string `json:"texto_ciclo,omitempty"`  // frase com a evidência

	// Balanço de créditos (usinas_balanco.go): salto_saldo | saldo_parado | credito_expirado
	AvisosCredito []string `json:"avisos_credito,omitempty"`

	// Situação do prazo de conexão (usinas_prazos.go); vazio = usina sem prazo acompanhado
	PrazoConexao string `json:"prazo_conexao,omitempty"`
}

// GetUsinasLista — GET /api/v1/usinas/lista — a lista usina-first (todas as usinas, inclusive as sem apontamento).
func GetUsinasLista(c *gin.Context) {
	db, err := usinasDB()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "banco indisponível"})
		return
	}
	// roster: todas as usinas (UCs) com faturas válidas (mesmo recorte do FonteUsinas, sem exigir consumo>0)
	rows, err := db.Query(`SELECT ` + usinaChaveUC + ` AS chave,
		ANY_VALUE(COALESCE(f.pasta_usina,'')) AS usina, ANY_VALUE(COALESCE(f.titular_nome,'')) AS titular,
		ANY_VALUE(COALESCE(f.distribuidora_sigla,'')) AS dist, ANY_VALUE(COALESCE(f.uc,'')) AS uc,
		COUNT(*) AS n, MIN(f.mes_referencia) AS mn, MAX(f.mes_referencia) AS mx
		FROM FATURA_USINA f
		WHERE f.duplicata_de IS NULL AND COALESCE(f.tipo_documento,'fatura_energia') NOT LIKE 'demonstrativo%'
		  AND f.mes_referencia REGEXP '^[0-9]{4}-[0-9]{2}' AND COALESCE(f.uc,'') <> ''
		GROUP BY chave`)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer rows.Close()
	idx := map[string]*UsinaResumo{}
	lista := []*UsinaResumo{}
	for rows.Next() {
		u := &UsinaResumo{}
		if rows.Scan(&u.Chave, &u.Usina, &u.Titular, &u.Distribuidora, &u.UC, &u.NFaturas, &u.PrimeiraFatura, &u.UltimaFatura) == nil {
			lista = append(lista, u)
			idx[u.Chave] = u
		}
	}
	if err := rows.Err(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// contagem de irregularidades: agrega os apontamentos (motor + regras selecionadas) por UC
	if res, err := usinasCacheGet(db); err == nil && res != nil {
		for _, a := range res.Apontamentos {
			u := idx[a.UCChave]
			if u == nil {
				continue
			}
			if len(a.Fichas) > 0 {
				u.NErro++
			}
			if len(a.Alertas) > 0 {
				u.NAlerta++
			}
			if len(a.Oportunidades) > 0 {
				u.NOport++
			}
			u.ValorErros += valorErroUsina(a)
			u.ValorOport += valorOportUsina(a)
		}
	}
	// apontamento de ciclo (saldo na 1ª fatura / faturou antes de ligar)
	for ch, a := range ciclosCacheGet(db) {
		if u := idx[ch]; u != nil {
			u.AlertaCiclo = a.Alerta
			u.TextoCiclo = a.Texto
		}
	}
	prazos := situacaoPrazoPorUsina(db)
	for _, u := range lista {
		u.PrazoConexao = prazos[u.Usina]
	}
	sort.Slice(lista, func(i, j int) bool {
		if lista[i].NErro != lista[j].NErro {
			return lista[i].NErro > lista[j].NErro
		}
		if lista[i].ValorErros != lista[j].ValorErros {
			return lista[i].ValorErros > lista[j].ValorErros
		}
		return lista[i].Usina < lista[j].Usina
	})
	balancos := balancosProntos(db) // nil enquanto o primeiro cálculo roda por trás: a tela consulta de novo
	for ch, meses := range balancos {
		if u := idx[ch]; u != nil {
			u.AvisosCredito = tiposDeAviso(meses)
		}
	}
	c.JSON(http.StatusOK, gin.H{"usinas": lista, "total": len(lista), "creditos_calculando": balancos == nil})
}

// UsinaFaturaResumo — uma fatura (mês) na linha do tempo da usina.
type UsinaFaturaResumo struct {
	IDFatura      string   `json:"id_fatura"`
	MesRef        string   `json:"mes_referencia"`
	TotalAPagar   float64  `json:"total_a_pagar"`
	Link          string   `json:"link_drive"`
	Metodo        string   `json:"metodo"`
	Fichas        []string `json:"fichas"`
	Alertas       []string `json:"alertas"`
	Oportunidades []string `json:"oportunidades"`
	ValorErros    float64  `json:"valor_erros"`
}

// UsinaEvento — um acontecimento na linha do tempo da usina. Hoje só eventos derivados das faturas;
// os eventos de documentação (ligação/conexão, vistoria, parecer de acesso) entram quando a aba
// "Anexos" do portal for ingerida (tabela DM_USINAS_DOCUMENTOS) — ver fonte="anexo".
type UsinaEvento struct {
	Tipo    string `json:"tipo"` // primeira_fatura | ultima_fatura | fatura | ligacao | vistoria | documento ...
	Data    string `json:"data"` // YYYY-MM-DD ou YYYY-MM
	Titulo  string `json:"titulo"`
	Detalhe string `json:"detalhe,omitempty"`
	Fonte   string `json:"fonte"` // fatura | anexo
}

// UsinaDocumento — um anexo da usina (aba Anexos do portal, tabela DM_USINAS_DOCUMENTOS).
type UsinaDocumento struct {
	Nome       string `json:"nome"`
	Tipo       string `json:"tipo"`
	DataUpload string `json:"data_upload,omitempty"` // quando foi anexado (não o evento)
	URL        string `json:"url,omitempty"`
	Indice     string `json:"indice,omitempty"` // do que o arquivo trata (lido do conteúdo, não do nome)
	Resumo     string `json:"resumo,omitempty"`
}

type usinaDetalhe struct {
	Chave         string              `json:"chave"`
	Usina         string              `json:"usina"`
	Titular       string              `json:"titular"`
	Distribuidora string              `json:"distribuidora"`
	UC            string              `json:"uc"`
	Faturas       []UsinaFaturaResumo `json:"faturas"`
	Eventos       []UsinaEvento       `json:"eventos"`
	Documentos    []UsinaDocumento    `json:"documentos"`
	Prazos        []UsinaPrazo        `json:"prazos"`

	// Cadastro (DM_USINAS, aba "Informações da usina") — preenchido quando a usina já foi ingerida.
	Situacao      string `json:"situacao,omitempty"`
	Conectada     string `json:"conectada,omitempty"`
	LigacaoAncora string `json:"ligacao_ancora,omitempty"` // YYYY-MM-DD (menor entre COD/COD Atual/Usina Full)

	// Check "1ª fatura atrasada": fato (meses entre a ligação/operação e a 1ª fatura capturada).
	GapPrimeiraFaturaMeses int  `json:"gap_primeira_fatura_meses,omitempty"`
	PrimeiraFaturaAtrasada bool `json:"primeira_fatura_atrasada,omitempty"`

	// Apontamento de ciclo (saldo na 1ª fatura / faturou antes de ligar) — evidência na própria usina.
	AlertaCiclo       string  `json:"alerta_ciclo,omitempty"` // "saldo_sem_geracao" | "fatura_antes_ligacao" | ""
	TextoCiclo        string  `json:"texto_ciclo,omitempty"`  // frase com os números
	SaldoPrimeira     float64 `json:"saldo_primeira_fatura,omitempty"`
	InjetadaPrimeira  float64 `json:"injetada_primeira_fatura,omitempty"`
	IDFaturaEvidencia string  `json:"id_fatura_evidencia,omitempty"` // fatura que comprova o apontamento (a 1ª)
}

// GetUsinaDetalhe — GET /api/v1/usinas/detalhe?chave=<uc_chave> — dossiê de uma usina:
// faturas mês a mês (com os apontamentos de cada uma) + linha do tempo de eventos.
func GetUsinaDetalhe(c *gin.Context) {
	chave := c.Query("chave")
	if chave == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "chave obrigatória"})
		return
	}
	db, err := usinasDB()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "banco indisponível"})
		return
	}
	rows, err := db.Query(`SELECT f.id_fatura, f.mes_referencia, COALESCE(f.total_a_pagar,0),
		COALESCE(f.link_drive,''), COALESCE(f.metodo,''), COALESCE(f.pasta_usina,''),
		COALESCE(f.titular_nome,''), COALESCE(f.distribuidora_sigla,''), COALESCE(f.uc,'')
		FROM FATURA_USINA f
		WHERE `+usinaChaveUC+` = ? AND f.duplicata_de IS NULL
		  AND COALESCE(f.tipo_documento,'fatura_energia') NOT LIKE 'demonstrativo%'
		  AND f.mes_referencia REGEXP '^[0-9]{4}-[0-9]{2}'
		ORDER BY f.mes_referencia`, chave)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer rows.Close()
	d := usinaDetalhe{Chave: chave, Faturas: []UsinaFaturaResumo{}, Eventos: []UsinaEvento{}}
	for rows.Next() {
		var f UsinaFaturaResumo
		var usina, titular, dist, uc string
		if rows.Scan(&f.IDFatura, &f.MesRef, &f.TotalAPagar, &f.Link, &f.Metodo, &usina, &titular, &dist, &uc) == nil {
			f.Fichas, f.Alertas, f.Oportunidades = []string{}, []string{}, []string{}
			d.Faturas = append(d.Faturas, f)
			if usina != "" {
				d.Usina = usina
			}
			if titular != "" {
				d.Titular = titular
			}
			if dist != "" {
				d.Distribuidora = dist
			}
			if uc != "" {
				d.UC = uc
			}
		}
	}
	if err := rows.Err(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if len(d.Faturas) == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "usina não encontrada"})
		return
	}

	// apontamentos de cada fatura (do cache do motor)
	if res, err := usinasCacheGet(db); err == nil && res != nil {
		porID := map[string]UsinaApontamento{}
		for _, a := range res.Apontamentos {
			porID[a.IDFatura] = a
		}
		for i := range d.Faturas {
			if a, ok := porID[d.Faturas[i].IDFatura]; ok {
				d.Faturas[i].Fichas = a.Fichas
				d.Faturas[i].Alertas = a.Alertas
				d.Faturas[i].Oportunidades = a.Oportunidades
				d.Faturas[i].ValorErros = valorErroUsina(a)
			}
		}
	}

	// cadastro da usina (DM_USINAS) — datas estruturadas p/ a linha do tempo + check de 1ª fatura.
	// Liga FATURA_USINA↔DM_USINAS pelo nome da pasta/usina (pasta_usina_thopen ou nome).
	var idUsina sql.NullInt64
	var cod, codAtual string
	var dConstr, dObra, dFull, dAncora, dEnerg sql.NullTime
	var obraReal sql.NullInt64
	_ = db.QueryRow(`SELECT id_usina, COALESCE(situacao,''), COALESCE(conectada,''),
		COALESCE(cod,''), COALESCE(cod_atual,''),
		data_construcao, data_obra_rede, obra_rede_realizado, data_usina_full, ligacao_ancora, data_energizacao
		FROM DM_USINAS WHERE pasta_usina_thopen = ? OR nome = ?
		ORDER BY (pasta_usina_thopen = ?) DESC LIMIT 1`, d.Usina, d.Usina, d.Usina).
		Scan(&idUsina, &d.Situacao, &d.Conectada, &cod, &codAtual, &dConstr, &dObra, &obraReal, &dFull, &dAncora, &dEnerg)

	addEv := func(t sql.NullTime, tipo, titulo, detalhe string) {
		if t.Valid {
			d.Eventos = append(d.Eventos, UsinaEvento{Tipo: tipo, Data: t.Time.Format("2006-01-02"),
				Titulo: titulo, Detalhe: detalhe, Fonte: "cadastro"})
		}
	}
	addEv(dConstr, "construcao", "Construção da usina", "")
	addEv(dEnerg, "energizacao", "Energização (documento de conexão)", "data do CUSD/CCER")
	obraDet := ""
	if obraReal.Int64 == 1 {
		obraDet = "realizada"
	}
	addEv(dObra, "obra_rede", "Obra de rede (conexão à distribuidora)", obraDet)
	addEv(dFull, "usina_full", "Usina plena (full)", "")
	if m := codMesAno(codAtual); m != "" { // COD Atual 'mm/aaaa' -> evento de operação comercial
		d.Eventos = append(d.Eventos, UsinaEvento{Tipo: "cod", Data: m, Titulo: "Operação comercial (COD)", Fonte: "cadastro"})
	} else if m := codMesAno(cod); m != "" {
		d.Eventos = append(d.Eventos, UsinaEvento{Tipo: "cod", Data: m, Titulo: "Operação comercial (COD)", Fonte: "cadastro"})
	}

	// linha do tempo das faturas
	primeira := d.Faturas[0]
	ultima := d.Faturas[len(d.Faturas)-1]
	d.Eventos = append(d.Eventos, UsinaEvento{
		Tipo: "primeira_fatura", Data: primeira.MesRef, Fonte: "fatura",
		Titulo: "1ª fatura capturada", Detalhe: "referência " + primeira.MesRef,
	})
	if ultima.IDFatura != primeira.IDFatura {
		d.Eventos = append(d.Eventos, UsinaEvento{
			Tipo: "ultima_fatura", Data: ultima.MesRef, Fonte: "fatura",
			Titulo: "última fatura capturada", Detalhe: "referência " + ultima.MesRef,
		})
	}
	sort.Slice(d.Eventos, func(i, j int) bool { return d.Eventos[i].Data < d.Eventos[j].Data })

	// check "1ª fatura atrasada": meses entre a âncora de ligação e a 1ª fatura capturada (fato, sem rótulo de urgência).
	if dAncora.Valid {
		d.LigacaoAncora = dAncora.Time.Format("2006-01-02")
		gap := mesesEntre(dAncora.Time.Format("2006-01"), primeira.MesRef)
		if gap > 0 {
			d.GapPrimeiraFaturaMeses = gap
			d.PrimeiraFaturaAtrasada = gap >= 2 // 1ª fatura ≥2 meses após a ligação = possível ressarcimento
		}
	}

	// apontamento de ciclo (saldo na 1ª fatura / faturou antes de ligar) — evidência na própria usina.
	if a, ok := ciclosCacheGet(db)[chave]; ok && a.Alerta != "" {
		d.AlertaCiclo = a.Alerta
		d.TextoCiclo = a.Texto
		d.SaldoPrimeira = a.SaldoAcum
		d.InjetadaPrimeira = a.Injetada
		d.IDFaturaEvidencia = primeira.IDFatura // a 1ª fatura é a prova
	}

	// documentos (anexos) da usina
	d.Documentos, d.Prazos = []UsinaDocumento{}, []UsinaPrazo{}
	if idUsina.Valid {
		d.Prazos = prazosDaUsina(db, idUsina.Int64)
		if dr, err := db.Query(`SELECT nome_arquivo, COALESCE(tipo_arquivo,''), COALESCE(url_download,''),
			DATE_FORMAT(data_upload,'%Y-%m-%d'), COALESCE(indice,''), COALESCE(resumo,'') FROM DM_USINAS_DOCUMENTOS
			WHERE id_usina = ? ORDER BY data_upload DESC, id`, idUsina.Int64); err == nil {
			defer dr.Close()
			for dr.Next() {
				var doc UsinaDocumento
				var dt sql.NullString
				if dr.Scan(&doc.Nome, &doc.Tipo, &doc.URL, &dt, &doc.Indice, &doc.Resumo) == nil {
					if dt.Valid {
						doc.DataUpload = dt.String
					}
					d.Documentos = append(d.Documentos, doc)
				}
			}
			if err := dr.Err(); err != nil {
				d.Documentos = []UsinaDocumento{}
			}
		}
	}
	c.JSON(http.StatusOK, d)
}

// codMesAno converte 'mm/aaaa' -> 'aaaa-mm' (vazio se não casar).
func codMesAno(s string) string {
	if len(s) == 7 && s[2] == '/' {
		return s[3:] + "-" + s[:2]
	}
	return ""
}

// mesesEntre conta os meses de a('YYYY-MM') até b('YYYY-MM'); negativo se b<a.
func mesesEntre(a, b string) int {
	pa, _ := time.Parse("2006-01", a)
	pb, _ := time.Parse("2006-01", b)
	if pa.IsZero() || pb.IsZero() {
		return 0
	}
	return int(pb.Year()-pa.Year())*12 + int(pb.Month()-pa.Month())
}
