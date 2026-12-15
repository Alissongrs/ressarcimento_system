package handlers

// Fase 3 da tela de Usinas: GET /api/v1/usinas/fatura?id=<id_fatura> devolve UMA fatura de usina
// "montada" — cabeçalho + itens (com tributos) + medições + demanda + GD + histórico — além do
// apontamento do motor (fichas/alertas/achados) para destacar os campos do erro na fatura.
// Somente leitura, sobre FATURA_USINA* (mesma fonte da aba de auditoria). Reusa usinasCacheGet.

import (
	"database/sql"
	"net/http"

	"github.com/gin-gonic/gin"
)

// fp — sql.NullFloat64 -> *float64 (mantém o nulo, pro front mostrar "—").
func fp(v sql.NullFloat64) *float64 {
	if v.Valid {
		x := v.Float64
		return &x
	}
	return nil
}

type ufItem struct {
	Ordem      int      `json:"ordem"`
	Descricao  string   `json:"descricao"`
	Componente string   `json:"componente"`
	Posto      string   `json:"posto"`
	Unidade    string   `json:"unidade"`
	Quantidade *float64 `json:"quantidade"`
	Tarifa     *float64 `json:"tarifa"`
	Valor      *float64 `json:"valor"`
	BaseICMS   *float64 `json:"base_icms"`
	AliqICMS   *float64 `json:"aliquota_icms"`
	ICMS       *float64 `json:"icms"`
	PIS        *float64 `json:"pis"`
	COFINS     *float64 `json:"cofins"`
}

type ufMed struct {
	Grandeza      string   `json:"grandeza"`
	Posto         string   `json:"posto"`
	Medidor       string   `json:"medidor"`
	Unidade       string   `json:"unidade"`
	LeituraAnt    *float64 `json:"leitura_anterior"`
	LeituraAtu    *float64 `json:"leitura_atual"`
	Constante     *float64 `json:"constante"`
	Consumo       *float64 `json:"consumo"`
	ConsumoFat    *float64 `json:"consumo_faturado"`
	FatorPotencia *float64 `json:"fator_potencia"`
}

type ufDem struct {
	Tipo       string   `json:"tipo"`
	Posto      string   `json:"posto"`
	Contratada *float64 `json:"contratada_kw"`
	Medida     *float64 `json:"medida_kw"`
	Faturada   *float64 `json:"faturada_kw"`
	Ultrapass  *float64 `json:"ultrapassagem_kw"`
}

type ufGD struct {
	Tipo       string   `json:"tipo"`
	Posto      string   `json:"posto"`
	KWh        *float64 `json:"kwh"`
	MesRef     string   `json:"mes_ref"`
	RefExpira  string   `json:"ref_expiracao"`
	UCBenef    string   `json:"uc_beneficiaria"`
	Percentual *float64 `json:"percentual"`
	Rotulo     string   `json:"rotulo"`
}

type ufHist struct {
	Mes       string   `json:"mes"`
	Serie     string   `json:"serie"`
	Posto     string   `json:"posto"`
	Valor     *float64 `json:"valor"`
	Unidade   string   `json:"unidade"`
	PelaMedia int      `json:"faturado_pela_media"`
}

type ufApont struct {
	Fichas   []string `json:"fichas"`
	Alertas  []string `json:"alertas"`
	Achados  []Achado `json:"achados"`
	ValorErr float64  `json:"valor_erros"`
}

type usinaFaturaFull struct {
	IDFatura     string `json:"id_fatura"`
	Titular      string `json:"titular"`
	TitularDoc   string `json:"titular_cnpj_cpf"`
	UC           string `json:"uc"`
	Instalacao   string `json:"instalacao"`
	Dist         string `json:"distribuidora"`
	DistSigla    string `json:"distribuidora_sigla"`
	DistCNPJ     string `json:"distribuidora_cnpj"`
	Classe       string `json:"classificacao"`
	Grupo        string `json:"grupo"`
	Subgrupo     string `json:"subgrupo"`
	Modalidade   string `json:"modalidade_tarifaria"`
	ModalidadeGD string `json:"modalidade_gd"`
	MesRef       string `json:"mes_referencia"`
	DataEmissao  string `json:"data_emissao"`
	Vencimento   string `json:"data_vencimento"`
	LeituraAnt   string `json:"leitura_anterior"`
	LeituraAtu   string `json:"leitura_atual"`
	DiasFat      int    `json:"dias_faturados"`
	NFNumero     string `json:"nf_numero"`
	NFSerie      string `json:"nf_serie"`
	NFChave      string `json:"nf_chave_acesso"`

	TotalAPagar   *float64 `json:"total_a_pagar"`
	TotalNF       *float64 `json:"total_nota_fiscal"`
	TotalICMS     *float64 `json:"total_icms"`
	TotalPIS      *float64 `json:"total_pis"`
	TotalCOFINS   *float64 `json:"total_cofins"`
	COSIP         *float64 `json:"cosip"`
	KWhInjetada   *float64 `json:"kwh_injetada_total"`
	KWhCompensada *float64 `json:"kwh_compensada_total"`
	DemContratada *float64 `json:"demanda_contratada_kw"`
	DemGeracao    *float64 `json:"demanda_geracao_kw"`
	SomaItens     *float64 `json:"soma_itens"`

	ValidacaoOK  sql.NullInt64 `json:"-"`
	Validacao    *int          `json:"validacao_ok"`
	LinkDrive    string        `json:"link_drive"`
	SefazSit     string        `json:"sefaz_situacao"`
	TipoDoc      string        `json:"tipo_documento"`
	MetodoExtrai string        `json:"metodo"`

	Itens       []ufItem `json:"itens"`
	Medicoes    []ufMed  `json:"medicoes"`
	Demanda     []ufDem  `json:"demanda"`
	GD          []ufGD   `json:"gd"`
	Historico   []ufHist `json:"historico"`
	Apontamento *ufApont `json:"apontamento,omitempty"`
}

// GetUsinaFatura — GET /api/v1/usinas/fatura?id=<id_fatura> — fatura de usina montada + apontamento.
func GetUsinaFatura(c *gin.Context) {
	id := c.Query("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id obrigatório"})
		return
	}
	db, err := usinasDB()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "banco indisponível"})
		return
	}

	f := usinaFaturaFull{
		IDFatura: id, Itens: []ufItem{}, Medicoes: []ufMed{}, Demanda: []ufDem{},
		GD: []ufGD{}, Historico: []ufHist{},
	}
	err = db.QueryRow(`SELECT COALESCE(titular_nome,''), COALESCE(titular_cnpj_cpf,''), COALESCE(uc,''),
		COALESCE(instalacao,''), COALESCE(distribuidora,''), COALESCE(distribuidora_sigla,''),
		COALESCE(distribuidora_cnpj,''), COALESCE(classificacao,''), COALESCE(grupo,''), COALESCE(subgrupo,''),
		COALESCE(modalidade_tarifaria,''), COALESCE(modalidade_gd,''), COALESCE(LEFT(mes_referencia,7),''),
		COALESCE(DATE_FORMAT(data_emissao,'%Y-%m-%d'),''), COALESCE(DATE_FORMAT(data_vencimento,'%Y-%m-%d'),''),
		COALESCE(DATE_FORMAT(leitura_anterior,'%Y-%m-%d'),''), COALESCE(DATE_FORMAT(leitura_atual,'%Y-%m-%d'),''),
		COALESCE(dias_faturados,0), COALESCE(nf_numero,''), COALESCE(nf_serie,''), COALESCE(nf_chave_acesso,''),
		total_a_pagar, total_nota_fiscal, total_icms, total_pis, total_cofins, cosip,
		kwh_injetada_total, kwh_compensada_total, demanda_contratada_kw, demanda_geracao_kw, soma_itens,
		validacao_ok, COALESCE(link_drive,''), COALESCE(sefaz_situacao,''),
		COALESCE(tipo_documento,'fatura_energia'), COALESCE(metodo,'')
		FROM FATURA_USINA WHERE id_fatura = ?`, id).Scan(
		&f.Titular, &f.TitularDoc, &f.UC, &f.Instalacao, &f.Dist, &f.DistSigla, &f.DistCNPJ, &f.Classe,
		&f.Grupo, &f.Subgrupo, &f.Modalidade, &f.ModalidadeGD, &f.MesRef, &f.DataEmissao, &f.Vencimento,
		&f.LeituraAnt, &f.LeituraAtu, &f.DiasFat, &f.NFNumero, &f.NFSerie, &f.NFChave,
		nullFloatScan(&f.TotalAPagar), nullFloatScan(&f.TotalNF), nullFloatScan(&f.TotalICMS),
		nullFloatScan(&f.TotalPIS), nullFloatScan(&f.TotalCOFINS), nullFloatScan(&f.COSIP),
		nullFloatScan(&f.KWhInjetada), nullFloatScan(&f.KWhCompensada), nullFloatScan(&f.DemContratada),
		nullFloatScan(&f.DemGeracao), nullFloatScan(&f.SomaItens), &f.ValidacaoOK,
		&f.LinkDrive, &f.SefazSit, &f.TipoDoc, &f.MetodoExtrai)
	if err == sql.ErrNoRows {
		c.JSON(http.StatusNotFound, gin.H{"error": "fatura não encontrada"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if f.ValidacaoOK.Valid {
		v := int(f.ValidacaoOK.Int64)
		f.Validacao = &v
	}

	// itens (com tributos linha a linha)
	if ir, e := db.Query(`SELECT ordem, COALESCE(descricao,''), COALESCE(componente,''), COALESCE(posto,''),
		COALESCE(unidade,''), quantidade_faturada, tarifa_com_tributos, valor, base_icms, aliquota_icms, icms, pis, cofins
		FROM FATURA_USINA_ITENS WHERE id_fatura = ? ORDER BY ordem`, id); e == nil {
		defer ir.Close()
		for ir.Next() {
			var it ufItem
			var q, t, v, bi, ai, ic, pi, co sql.NullFloat64
			if ir.Scan(&it.Ordem, &it.Descricao, &it.Componente, &it.Posto, &it.Unidade,
				&q, &t, &v, &bi, &ai, &ic, &pi, &co) == nil {
				it.Quantidade, it.Tarifa, it.Valor = fp(q), fp(t), fp(v)
				it.BaseICMS, it.AliqICMS, it.ICMS = fp(bi), fp(ai), fp(ic)
				it.PIS, it.COFINS = fp(pi), fp(co)
				f.Itens = append(f.Itens, it)
			}
		}
		_ = ir.Err()
	}

	// medições (leituras)
	if mr, e := db.Query(`SELECT COALESCE(grandeza,''), COALESCE(posto,''), COALESCE(medidor,''), COALESCE(unidade,''),
		leitura_anterior, leitura_atual, constante, consumo, consumo_faturado, fator_potencia
		FROM FATURA_USINA_MEDICOES WHERE id_fatura = ? ORDER BY ordem`, id); e == nil {
		defer mr.Close()
		for mr.Next() {
			var m ufMed
			var la, lt, k, co, cf, fpot sql.NullFloat64
			if mr.Scan(&m.Grandeza, &m.Posto, &m.Medidor, &m.Unidade, &la, &lt, &k, &co, &cf, &fpot) == nil {
				m.LeituraAnt, m.LeituraAtu, m.Constante = fp(la), fp(lt), fp(k)
				m.Consumo, m.ConsumoFat, m.FatorPotencia = fp(co), fp(cf), fp(fpot)
				f.Medicoes = append(f.Medicoes, m)
			}
		}
		_ = mr.Err()
	}

	// demanda
	if dr, e := db.Query(`SELECT COALESCE(tipo,''), COALESCE(posto,''), contratada_kw, medida_kw, faturada_kw, faturada_ultrapassagem_kw
		FROM FATURA_USINA_DEMANDA WHERE id_fatura = ? ORDER BY ordem`, id); e == nil {
		defer dr.Close()
		for dr.Next() {
			var d ufDem
			var ct, md, ft, ul sql.NullFloat64
			if dr.Scan(&d.Tipo, &d.Posto, &ct, &md, &ft, &ul) == nil {
				d.Contratada, d.Medida, d.Faturada, d.Ultrapass = fp(ct), fp(md), fp(ft), fp(ul)
				f.Demanda = append(f.Demanda, d)
			}
		}
		_ = dr.Err()
	}

	// GD (compensação) — fora o rateio interno
	if gr, e := db.Query(`SELECT COALESCE(tipo,''), COALESCE(posto,''), kwh, COALESCE(mes_ref,''),
		COALESCE(ref_expiracao,''), COALESCE(uc_beneficiaria,''), percentual, COALESCE(rotulo,'')
		FROM FATURA_USINA_GD WHERE id_fatura = ? AND COALESCE(tipo,'') <> 'rateio' ORDER BY ordem`, id); e == nil {
		defer gr.Close()
		for gr.Next() {
			var g ufGD
			var kwh, pc sql.NullFloat64
			if gr.Scan(&g.Tipo, &g.Posto, &kwh, &g.MesRef, &g.RefExpira, &g.UCBenef, &pc, &g.Rotulo) == nil {
				g.KWh, g.Percentual = fp(kwh), fp(pc)
				f.GD = append(f.GD, g)
			}
		}
		_ = gr.Err()
	}

	// histórico impresso de consumo
	if hr, e := db.Query(`SELECT COALESCE(mes,''), COALESCE(serie,''), COALESCE(posto,''), valor, COALESCE(unidade,''),
		COALESCE(faturado_pela_media,0) FROM FATURA_USINA_HISTORICO WHERE id_fatura = ? ORDER BY ordem`, id); e == nil {
		defer hr.Close()
		for hr.Next() {
			var h ufHist
			var v sql.NullFloat64
			if hr.Scan(&h.Mes, &h.Serie, &h.Posto, &v, &h.Unidade, &h.PelaMedia) == nil {
				h.Valor = fp(v)
				f.Historico = append(f.Historico, h)
			}
		}
		_ = hr.Err()
	}

	// apontamento do motor (do cache) — fichas/alertas/achados pra destacar o erro
	if res, e := usinasCacheGet(db); e == nil && res != nil {
		for _, a := range res.Apontamentos {
			if a.IDFatura == id {
				ap := ufApont{Fichas: a.Fichas, Alertas: a.Alertas, Achados: a.Achados, ValorErr: valorErroUsina(a)}
				if ap.Fichas == nil {
					ap.Fichas = []string{}
				}
				if ap.Alertas == nil {
					ap.Alertas = []string{}
				}
				if ap.Achados == nil {
					ap.Achados = []Achado{}
				}
				f.Apontamento = &ap
				break
			}
		}
	}

	c.JSON(http.StatusOK, f)
}

// nullFloatScan devolve um destino de Scan que escreve num *float64 só quando a coluna não é NULL.
func nullFloatScan(dst **float64) any { return &nfScan{dst} }

type nfScan struct{ dst **float64 }

func (s *nfScan) Scan(src any) error {
	var n sql.NullFloat64
	if err := n.Scan(src); err != nil {
		return err
	}
	if n.Valid {
		v := n.Float64
		*s.dst = &v
	} else {
		*s.dst = nil
	}
	return nil
}
