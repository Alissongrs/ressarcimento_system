package procedit

// Pedido de FATURA ("preciso das faturas de 08, 09 e 10/2026 da unidade 0000603104002").
//
// Até 22/12/2026 esse pedido não tinha caminho próprio: ou caía no relatório de PROCESSOS do
// cliente (pedidos #47, #48 e #91: a frase citava "Claro") ou ia para o worker. Aqui ele vira uma
// consulta pronta (só leitura) que devolve as faturas com o link do PDF, procurando nas três
// bases: Claro, energia (FDE) e água.
//
// Dois cuidados com os dados:
//   - o nº da unidade é gravado como impresso ("0000603104002", "2.959.734.045-69"), então a busca
//     tenta as variações de pontuação e de zeros à esquerda, sempre por igualdade (usa o índice);
//   - na base Claro, "mes_referencia" com dia (13/09/2026) é o VENCIMENTO, não o mês da fatura. O
//     mês é calculado pela leitura/emissão guardadas em dados_json (ver refFaturaClaro).

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"regexp"
	"ressarcimento-backend/leituras"
	"sort"
	"strconv"
	"strings"
	"time"
)

const relFaturasUC = "faturas_uc"

const (
	maxUCsPedido   = 10
	maxMesesPedido = 60
	maxFaturasUC   = 400
	folgaMeses     = 4 // mês impresso a mais que isto da data do arquivo = leitura errada
)

var (
	reFatura = regexp.MustCompile(`\bfaturas?\b|\bcontas? de (luz|energia|agua)\b|\b(segunda|2a|2ª) via\b`)
	// pedido sobre faturas que NÃO é "me dê a fatura": levantamento, regra, comparação…
	reFaturaOutroFim = regexp.MustCompile(`\bprocessos\b|protocolo|\bregras?\b|apontament|auditad|auditoria|divergen|irregularidade|\bquant(as|os|idade)\b|\bmedia\b|compar(ar|e|ativo|acao)|duplicad|outro numero|(qual|descobr\w*|informe) .{0,25}(numero|uc|unidade) (nov|antig|atual|correspond)`)
	reFatPR          = regexp.MustCompile(`\bpr-\d{4}-\d+\b`)
	reFatProc        = regexp.MustCompile(`\bprocessos?\s*(?:n[o.]*\s*)?#?\s*(\d{3,9})\b`)
	reFatCNPJ        = regexp.MustCompile(`\b\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}\b`)
	reFatMedidor     = regexp.MustCompile(`\b(medidor(es)?|telefone|cnpj|cpf|hidrometro)\s*(?:n[o.]*\s*)?[:#]?\s*[\da-z./-]*\d[\da-z./-]*`)
	reFatDinheiro    = regexp.MustCompile(`r\$\s*[\d.,]+`)
	reFatDataCheia   = regexp.MustCompile(`\b\d{1,2}/(\d{1,2}/\d{4})\b`)
	reFatNumDeAno    = regexp.MustCompile(`\b(\d{1,2})\s+de\s+(20\d{2})\b`)
	reFatNumero      = regexp.MustCompile(`\d[\d./-]*\d`)
	reFatPareceMes   = regexp.MustCompile(`^(\d{1,2}[/-]\d{2}|\d{1,2}[/-]\d{4}|\d{4}[/-]\d{1,2})$`)
	reUltimasN       = regexp.MustCompile(`\bultim[ao]s?\s+(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|doze)\b`)
	reUltimaFat      = regexp.MustCompile(`\bultima (fatura|conta)\b|\b(fatura|conta) mais recente\b`)
	reSoDigitos      = regexp.MustCompile(`\D`)
	reAnoSolto       = regexp.MustCompile(`\b(20[12]\d)\b`)
)

var mesesPT = map[string]int{
	"janeiro": 1, "fevereiro": 2, "marco": 3, "abril": 4, "maio": 5, "junho": 6, "julho": 7,
	"agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12,
	"jan": 1, "fev": 2, "mar": 3, "abr": 4, "mai": 5, "jun": 6, "jul": 7, "ago": 8, "set": 9,
	"out": 10, "nov": 11, "dez": 12,
}

func init() {
	// antes de todos: "faturas da UC X no banco da Claro" casaria com relatório de cliente.
	relatorios = append([]reportDef{{
		chave:  relFaturasUC,
		match:  ehPedidoFatura,
		params: paramsFaturas,
		preview: func(p map[string]string) string {
			alvo := "da unidade " + strings.ReplaceAll(p["ucs"], ",", ", ")
			if p["ucs"] == "" {
				alvo = "da unidade do processo " + p["processo"]
			}
			return fmt.Sprintf("Faturas (PDF) %s%s: mês, vencimento, valor e o link para abrir cada fatura.", alvo, descPeriodoFat(p))
		},
		run: runFaturasUC,
	}}, relatorios...)
}

// ehPedidoFatura: a frase (normalizada) pede as faturas de uma unidade (ou de um processo).
func ehPedidoFatura(n string) bool {
	if !reFatura.MatchString(n) || reFaturaOutroFim.MatchString(n) || reEscrita.MatchString(n) {
		return false
	}
	p := paramsFaturas(n)
	return p["ucs"] != "" || p["processo"] != ""
}

// AcaoFaturas monta a ação de leitura do pedido de fatura (nil quando o texto não é um).
func AcaoFaturas(msg string) *Acao {
	n := norm(msg)
	if !ehPedidoFatura(n) {
		return nil
	}
	return &Acao{Op: "relatorio", Relatorio: relFaturasUC, Params: paramsFaturas(n), Rotulo: "faturas"}
}

func paramsFaturas(n string) map[string]string {
	p := map[string]string{}
	ucs, resto := ucsDoTexto(n)
	if len(ucs) > 0 {
		p["ucs"] = strings.Join(ucs, ",")
	} else if m := reFatPR.FindString(n); m != "" {
		p["processo"] = strings.ToUpper(m)
	} else if m := reFatProc.FindStringSubmatch(n); m != nil {
		p["processo"] = m[1]
	}
	if ms := mesesDoTexto(resto, time.Now()); len(ms) > 0 {
		p["meses"] = strings.Join(ms, ",")
	} else if m := reUltimasN.FindStringSubmatch(resto); m != nil {
		p["ultimas"] = numeroPT(m[1])
		if m[1] == "doze" {
			p["ultimas"] = "12"
		}
	} else if reUltimaFat.MatchString(resto) {
		p["ultimas"] = "1"
	} else if as := reAnoSolto.FindAllString(resto, -1); len(as) > 0 {
		p["anos"] = strings.Join(semRepetir(as), ",")
	}
	// "UC 389… - nova UC 2.959…": os dois números são da mesma unidade
	if len(ucs) == 2 && reUCMuda.MatchString(n) {
		p["mesma"] = "1"
	}
	return p
}

// ucsDoTexto separa os nºs de unidade e devolve o texto SEM eles (para a leitura dos meses).
func ucsDoTexto(n string) ([]string, string) {
	for _, re := range []*regexp.Regexp{reFatPR, reFatProc, reFatCNPJ, reFatMedidor, reFatDinheiro} {
		n = re.ReplaceAllString(n, " ")
	}
	n = reFatDataCheia.ReplaceAllString(n, " $1") // 11/08/2025 → 08/2025
	var ucs []string
	resto := reFatNumero.ReplaceAllStringFunc(n, func(t string) string {
		if reFatPareceMes.MatchString(t) {
			return t
		}
		if d := len(reSoDigitos.ReplaceAllString(t, "")); d < 5 || d > 16 {
			return t
		}
		ucs = append(ucs, t)
		return " ; "
	})
	ucs = semRepetir(ucs)
	if len(ucs) > maxUCsPedido {
		ucs = ucs[:maxUCsPedido]
	}
	return ucs, resto
}

// UnidadesDoTexto devolve os nºs de unidade citados (até 3), quando a frase fala de unidade ou fatura.
func UnidadesDoTexto(msg string) []string {
	n := norm(msg)
	if !reUCTermo.MatchString(n) && !reFatura.MatchString(n) {
		return nil
	}
	ucs, _ := ucsDoTexto(n)
	if len(ucs) > 3 {
		ucs = ucs[:3]
	}
	return ucs
}

func semRepetir(in []string) []string {
	vistos, out := map[string]bool{}, []string{}
	for _, s := range in {
		if s != "" && !vistos[s] {
			vistos[s] = true
			out = append(out, s)
		}
	}
	return out
}

// ---------- meses ----------

var (
	reTokMes   = regexp.MustCompile(`\b(\d{4})[/-](\d{1,2})\b|\b(\d{1,2})[/-](\d{4}|\d{2})\b|\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b(?:\s*(?:/|-|de|do)?\s*(20\d{2}|\d{2})\b)?|\b(\d{1,2})\b`)
	reSepLista = regexp.MustCompile(`^\s*(?:,|/|e|,\s*e|mes|mes de|e o mes de|e de|de)?\s*$`)
	reSepFaixa = regexp.MustCompile(`^\s*(?:a|ate|-|a o mes de|ate o mes de)\s*$`)
)

type tokMes struct {
	mes, ano int
	firme    bool // tem ano ou é o nome do mês por extenso; número solto só vale em lista
	ini, fim int
	faixa    bool // ligado ao token anterior por "a"/"até"
	junto    bool // ligado ao anterior por vírgula/"e"
}

// mesesDoTexto lê os meses pedidos → ["2026-08", …] em ordem. Aceita "08, 09 e 10/2026",
// "setembro/2026", "10/2024 a 04/2025", "set a dez de 2026" e mês sem ano (o mais recente).
func mesesDoTexto(n string, hoje time.Time) []string {
	n = reFatNumDeAno.ReplaceAllString(n, "$1/$2")
	atoi := func(s string) int { v, _ := strconv.Atoi(s); return v }
	ano4 := func(a int) int {
		if a > 0 && a < 100 {
			return 2000 + a
		}
		return a
	}
	var ts []tokMes
	for _, ix := range reTokMes.FindAllStringSubmatchIndex(n, -1) {
		g := func(i int) string {
			if ix[2*i] < 0 {
				return ""
			}
			return n[ix[2*i]:ix[2*i+1]]
		}
		t := tokMes{ini: ix[0], fim: ix[1]}
		switch {
		case g(1) != "":
			t.ano, t.mes, t.firme = atoi(g(1)), atoi(g(2)), true
		case g(3) != "":
			t.mes, t.ano, t.firme = atoi(g(3)), ano4(atoi(g(4))), true
		case g(5) != "":
			t.mes, t.ano = mesesPT[g(5)], ano4(atoi(g(6)))
			t.firme = t.ano > 0 || len(g(5)) > 3
		default:
			t.mes = atoi(g(7))
		}
		if t.mes < 1 || t.mes > 12 || (t.ano != 0 && (t.ano < 2005 || t.ano > hoje.Year()+1)) {
			continue
		}
		if len(ts) > 0 {
			sep := n[ts[len(ts)-1].fim:t.ini]
			t.faixa = reSepFaixa.MatchString(sep)
			t.junto = t.faixa || reSepLista.MatchString(sep)
		}
		ts = append(ts, t)
	}
	// grupos ligados por vírgula/"e"/"a": valem se algum membro for firme
	vistos := map[string]bool{}
	for i := 0; i < len(ts); {
		j := i + 1
		for j < len(ts) && ts[j].junto {
			j++
		}
		addGrupoMeses(ts[i:j], hoje, vistos)
		i = j
	}
	out := make([]string, 0, len(vistos))
	for k := range vistos {
		out = append(out, k)
	}
	sort.Strings(out)
	if len(out) > maxMesesPedido {
		out = out[len(out)-maxMesesPedido:]
	}
	return out
}

func addGrupoMeses(g []tokMes, hoje time.Time, vistos map[string]bool) {
	firme := false
	for _, t := range g {
		firme = firme || t.firme
	}
	if !firme {
		return
	}
	// ano que falta: vale o do próximo mês com ano; senão o do anterior; senão o mais recente
	for i := len(g) - 2; i >= 0; i-- {
		if g[i].ano == 0 && g[i+1].ano != 0 {
			g[i].ano = g[i+1].ano
			if g[i+1].faixa && g[i].mes > g[i+1].mes { // "setembro a março de 2026"
				g[i].ano--
			}
		}
	}
	for i := range g {
		if g[i].ano != 0 {
			continue
		}
		if i > 0 {
			g[i].ano = g[i-1].ano
			if g[i].faixa && g[i].mes < g[i-1].mes {
				g[i].ano++
			}
			continue
		}
		g[i].ano = hoje.Year()
		if g[i].mes > int(hoje.Month()) {
			g[i].ano--
		}
	}
	add := func(m int) { vistos[fmt.Sprintf("%04d-%02d", m/12, m%12+1)] = true }
	for i, t := range g {
		m := t.ano*12 + t.mes - 1
		add(m)
		if t.faixa && i > 0 {
			ini := g[i-1].ano*12 + g[i-1].mes - 1
			for k := ini; k <= m && k < ini+maxMesesPedido; k++ {
				add(k)
			}
		}
	}
}

func mesBR(ym string) string {
	if len(ym) == 7 {
		return ym[5:] + "/" + ym[:4]
	}
	return ym
}

func listaMesesBR(ms []string) string {
	out := make([]string, len(ms))
	for i, m := range ms {
		out[i] = mesBR(m)
	}
	return strings.Join(out, ", ")
}

func descPeriodoFat(p map[string]string) string {
	switch {
	case p["meses"] != "":
		return " de " + listaMesesBR(strings.Split(p["meses"], ","))
	case p["ultimas"] == "1":
		return ", a mais recente"
	case p["ultimas"] != "":
		return ", as " + p["ultimas"] + " mais recentes"
	case p["anos"] != "":
		return " de " + strings.ReplaceAll(p["anos"], ",", ", ")
	}
	return ", todos os meses que temos"
}

// ---------- nº da unidade ----------

// variantesUC devolve as formas em que o mesmo número aparece impresso nas faturas.
func variantesUC(uc string) []string {
	d := reSoDigitos.ReplaceAllString(uc, "")
	s := strings.TrimLeft(d, "0")
	out := []string{strings.TrimSpace(uc), d, s}
	if len(s) < 5 {
		return semRepetir(out[:2])
	}
	for _, tam := range []int{8, 9, 10, 11, 12, 13, 14} {
		if len(s) < tam {
			out = append(out, strings.Repeat("0", tam-len(s))+s)
		}
	}
	for _, x := range semRepetir([]string{d, s}) {
		k := len(x)
		if k >= 9 && k <= 13 { // 2.959.734.045-69 (padrão nacional novo)
			corpo, dv := x[:k-2], x[k-2:]
			var partes []string
			for len(corpo) > 3 {
				partes = append([]string{corpo[len(corpo)-3:]}, partes...)
				corpo = corpo[:len(corpo)-3]
			}
			out = append(out, strings.Join(append([]string{corpo}, partes...), ".")+"-"+dv)
		}
		out = append(out, x[:k-1]+"-"+x[k-1:]) // 1234567-8
		if k >= 13 {
			out = append(out, x[:k-2]+"-"+x[k-2:]) // 0000492749002-10
		}
		if k >= 8 && k <= 11 { // Energisa: 5/2445677-4, 10/2445677-4
			out = append(out, x[:1]+"/"+x[1:k-1]+"-"+x[k-1:], x[:2]+"/"+x[2:k-1]+"-"+x[k-1:])
		}
	}
	return semRepetir(out)
}

func inSQL(vals []string) (string, []interface{}) {
	args := make([]interface{}, len(vals))
	for i, v := range vals {
		args[i] = v
	}
	return "(" + strings.TrimSuffix(strings.Repeat("?,", len(vals)), ",") + ")", args
}

// ---------- mês da fatura Claro ----------

var (
	reClaroVenc = regexp.MustCompile(`^(\d{2})/(\d{2})/(\d{4})$`)
	reClaroMesA = regexp.MustCompile(`^(\d{1,2})/(\d{4})$`)
	reClaroNome = regexp.MustCompile(`^([a-z]{3})[a-z]*[/ -](\d{4})$`)
	reClaroISO  = regexp.MustCompile(`^(\d{4})-(\d{2})(?:-\d{2})?`)
	reArqClaro  = regexp.MustCompile(`^(20\d{2})(\d{2})\d{6}`)
)

type dadosClaro struct {
	Documento struct {
		Emissao    string `json:"emissao"`
		Vencimento string `json:"vencimento"`
	} `json:"documento"`
	Medicao struct {
		LeitAtual string `json:"leit_atual"`
	} `json:"medicao"`
}

// refFaturaClaro devolve (mês de referência "AAAA-MM", vencimento "dd/mm/aaaa").
func refFaturaClaro(mesCol, arquivo, dadosJSON string) (string, string) {
	var d dadosClaro
	_ = json.Unmarshal([]byte(dadosJSON), &d) // JSON ausente/diferente → usa só as colunas
	idx := func(ano, mes string) int {
		a, _ := strconv.Atoi(ano)
		m, _ := strconv.Atoi(mes)
		if m < 1 || m > 12 || a < 2005 {
			return 0
		}
		return a*12 + m - 1
	}
	doDia := func(s string) int {
		if m := reClaroVenc.FindStringSubmatch(strings.TrimSpace(s)); m != nil {
			return idx(m[3], m[2])
		}
		return 0
	}
	arq := 0
	if m := reArqClaro.FindStringSubmatch(arquivo); m != nil {
		arq = idx(m[1], m[2])
	}
	perto := func(v int) bool {
		return v > 0 && (arq == 0 || (v-arq <= folgaMeses && arq-v <= folgaMeses))
	}
	mc := norm(mesCol)
	venc := strings.TrimSpace(d.Documento.Vencimento)
	if doDia(venc) == 0 {
		venc = ""
	}
	ref := 0
	if m := reClaroMesA.FindStringSubmatch(mc); m != nil {
		ref = idx(m[2], m[1])
	} else if m := reClaroNome.FindStringSubmatch(mc); m != nil {
		ref = idx(m[2], strconv.Itoa(mesesPT[m[1]]))
	} else if m := reClaroISO.FindStringSubmatch(mc); m != nil {
		ref = idx(m[1], m[2])
	} else if doDia(mc) > 0 && venc == "" {
		venc = mc
	}
	if !perto(ref) {
		ref = 0
		for _, c := range []int{doDia(d.Medicao.LeitAtual), doDia(d.Documento.Emissao), doDia(venc) - 1, arq} {
			if perto(c) {
				ref = c
				break
			}
		}
	}
	if ref == 0 {
		return "", venc
	}
	return fmt.Sprintf("%04d-%02d", ref/12, ref%12+1), venc
}

// ---------- consulta ----------

type fatAchada struct {
	uc, ref, venc, dist, cliente, consumo, link, obs string
	valor                                            float64
}

func (f fatAchada) mesVenc() string {
	if m := reClaroVenc.FindStringSubmatch(f.venc); m != nil {
		return m[3] + "-" + m[2]
	}
	return ""
}

func runFaturasUC(db *sql.DB, p map[string]string) ([]string, [][]string, string, error) {
	cols := []string{"Unidade", "Mês de referência", "Fatura (PDF)", "Vencimento", "Distribuidora", "Cliente", "Consumo", "Valor da fatura (R$)", "Observação"}
	var ucs []string
	if p["ucs"] != "" {
		ucs = strings.Split(p["ucs"], ",")
	} else {
		var err error
		if ucs, err = ucsDoProcesso(db, p["processo"]); err != nil {
			return nil, nil, "", err
		}
		if len(ucs) == 0 {
			return cols, [][]string{}, "Não achei a unidade do processo " + p["processo"] + ". Peça as faturas pelo número da unidade.", nil
		}
		p = comChave(p, "mesma", "1") // uc e uc_atual do mesmo processo
	}
	grupos := [][]string{}
	if p["mesma"] == "1" {
		grupos = append(grupos, ucs)
	} else {
		for _, u := range ucs {
			grupos = append(grupos, []string{u})
		}
	}
	linhas := [][]string{}
	var frases []string
	for _, g := range grupos {
		todas, err := buscarFaturas(db, g)
		if err != nil {
			return nil, nil, "", err
		}
		sel, frase := escolherFaturas(todas, p, strings.Join(g, " / "))
		frases = append(frases, frase)
		for _, f := range sel {
			link := f.link
			if !strings.HasPrefix(link, "http") {
				link = "PDF ainda não publicado"
			}
			linhas = append(linhas, []string{celulaBR(f.uc), mesBR(f.ref), link, f.venc, celulaBR(f.dist), celulaBR(f.cliente),
				f.consumo, valorOuVazio(f.valor), f.obs})
		}
	}
	return cols, linhas, strings.Join(frases, " "), nil
}

func comChave(p map[string]string, k, v string) map[string]string {
	n := map[string]string{}
	for a, b := range p {
		n[a] = b
	}
	n[k] = v
	return n
}

// escolherFaturas aplica o período pedido e escreve, em português, o que foi e o que não foi achado.
func escolherFaturas(todas []fatAchada, p map[string]string, nome string) ([]fatAchada, string) {
	sort.SliceStable(todas, func(i, j int) bool { return todas[i].ref > todas[j].ref })
	if len(todas) == 0 {
		return nil, fmt.Sprintf("Não há fatura da unidade %s nas bases do sistema (Claro, energia e água). Confira o número; se estiver certo, use \"Rejeitar e corrigir\" para pedir a busca fora do banco.", nome)
	}
	tem := []string{}
	for i := len(todas) - 1; i >= 0; i-- {
		tem = append(tem, todas[i].ref)
	}
	tem = semRepetir(tem)

	switch {
	case p["meses"] != "":
		pedidos := strings.Split(p["meses"], ",")
		var sel []fatAchada
		usado := map[int]bool{}
		var faltam []string
		for _, m := range pedidos {
			achou := false
			for i, f := range todas {
				if f.ref == m {
					usado[i], achou = true, true
					sel = append(sel, f)
				}
			}
			if !achou {
				faltam = append(faltam, m)
			}
		}
		// quem pede "a fatura de setembro" às vezes fala da que VENCE em setembro
		for _, m := range faltam {
			for i, f := range todas {
				if f.mesVenc() == m && !usado[i] {
					usado[i] = true
					f.obs = strings.TrimPrefix(f.obs+"; vence em "+mesBR(m), "; ")
					sel = append(sel, f)
				}
			}
		}
		fr := fmt.Sprintf("Unidade %s: %s.", nome, plural(len(sel), "fatura encontrada", "faturas encontradas"))
		if len(faltam) > 0 {
			fr += fmt.Sprintf(" Sem fatura de referência %s no banco. Meses que temos: %s.", listaMesesBR(faltam), resumoMeses(tem))
		}
		return sel, fr
	case p["ultimas"] != "":
		k, _ := strconv.Atoi(p["ultimas"])
		if k < 1 {
			k = 1
		}
		if k > len(todas) {
			k = len(todas)
		}
		return todas[:k], fmt.Sprintf("Unidade %s: %s.", nome, plural(k, "fatura mais recente", "faturas mais recentes"))
	case p["anos"] != "":
		var sel []fatAchada
		for _, f := range todas {
			if len(f.ref) >= 4 && strings.Contains(p["anos"], f.ref[:4]) {
				sel = append(sel, f)
			}
		}
		fr := fmt.Sprintf("Unidade %s: %s em %s.", nome, plural(len(sel), "fatura", "faturas"), strings.ReplaceAll(p["anos"], ",", ", "))
		if len(sel) == 0 {
			fr += " Meses que temos: " + resumoMeses(tem) + "."
		}
		return sel, fr
	}
	return todas, fmt.Sprintf("Unidade %s: %s.", nome, plural(len(todas), "fatura encontrada", "faturas encontradas"))
}

func plural(n int, um, varios string) string {
	if n == 0 {
		return "nenhuma " + um
	}
	if n == 1 {
		return "1 " + um
	}
	return fmt.Sprintf("%d %s", n, varios)
}

// resumoMeses junta meses seguidos: "01/2026 a 06/2026, 10/2026".
func resumoMeses(ms []string) string {
	num := func(s string) int {
		if len(s) != 7 {
			return -9
		}
		a, _ := strconv.Atoi(s[:4])
		m, _ := strconv.Atoi(s[5:])
		return a*12 + m
	}
	var out []string
	for i := 0; i < len(ms); {
		if ms[i] == "" {
			i++
			continue
		}
		j := i
		for j+1 < len(ms) && num(ms[j+1]) == num(ms[j])+1 {
			j++
		}
		if j > i {
			out = append(out, mesBR(ms[i])+" a "+mesBR(ms[j]))
		} else {
			out = append(out, mesBR(ms[i]))
		}
		i = j + 1
	}
	if len(out) == 0 {
		return "mês não identificado"
	}
	return strings.Join(out, ", ")
}

func ucsDoProcesso(db *sql.DB, ref string) ([]string, error) {
	q := `SELECT uc, uc_atual FROM FT_PROCESSOS WHERE id_processo=?`
	if strings.HasPrefix(ref, "PR-") {
		q = `SELECT uc, uc_atual FROM FT_PROCESSOS WHERE codigo_publico=?`
	}
	var a, b sql.NullString
	err := db.QueryRow(q, ref).Scan(&a, &b)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []string
	for _, x := range []string{a.String, b.String} {
		if len(reSoDigitos.ReplaceAllString(x, "")) >= 5 {
			out = append(out, strings.TrimSpace(x))
		}
	}
	return semRepetir(out), nil
}

// buscarFaturas lê as três bases para os números de UMA unidade (atual/antigo).
func buscarFaturas(db *sql.DB, ucs []string) ([]fatAchada, error) {
	var vars []string
	for _, u := range ucs {
		vars = append(vars, variantesUC(u)...)
	}
	in, args := inSQL(semRepetir(vars))

	var out []fatAchada
	vistas := map[string]bool{}
	add := func(f fatAchada) {
		k := f.link
		if k == "" {
			k = f.uc + "|" + f.ref + "|" + strconv.FormatFloat(f.valor, 'f', 2, 64)
		}
		if !vistas[k] {
			vistas[k] = true
			out = append(out, f)
		}
	}

	// Claro — um SELECT por coluna indexada (OR entre colunas perderia o índice).
	// "in" só tem interrogações; os valores vão como parâmetros.
	q := fmt.Sprintf(`SELECT COALESCE(c.numero_instalacao,''), COALESCE(c.mes_referencia,''), COALESCE(c.arquivo_origem,''),
		COALESCE(c.dados_json,''), COALESCE(c.distribuidora,''), COALESCE(c.nome_cliente,''), COALESCE(c.consumo_kwh,0),
		COALESCE(c.valor_total,0), COALESCE(c.link,'')
		FROM FATURA_CLARO_DADOS_EXTRAIDOS c JOIN (
			SELECT id FROM FATURA_CLARO_DADOS_EXTRAIDOS WHERE numero_instalacao IN %[1]s
			UNION SELECT id FROM FATURA_CLARO_DADOS_EXTRAIDOS WHERE codigo_uc IN %[1]s
			UNION SELECT id FROM FATURA_CLARO_DADOS_EXTRAIDOS WHERE numero_instalacao_relacionado IN %[1]s
		) x ON x.id=c.id ORDER BY c.id DESC LIMIT %[2]d`, in, maxFaturasUC) // #nosec G201
	var a3 []interface{}
	for i := 0; i < 3; i++ {
		a3 = append(a3, args...)
	}
	rows, err := db.Query(q, a3...)
	if err != nil {
		return nil, fmt.Errorf("faturas Claro: %w", err)
	}
	for rows.Next() {
		var f fatAchada
		var mes, arq, dj string
		var kwh float64
		if err := rows.Scan(&f.uc, &mes, &arq, &dj, &f.dist, &f.cliente, &kwh, &f.valor, &f.link); err != nil {
			leituras.Registrar("faturas Claro", err)
			continue
		}
		f.ref, f.venc = refFaturaClaro(mes, arq, dj)
		f.consumo = consumoBR(kwh, "kWh")
		if f.cliente == "" {
			f.cliente = "CLARO"
		}
		add(f)
	}
	if err := fecharLinhas(rows, "faturas Claro"); err != nil {
		return nil, err
	}

	// Energia (FDE): mes_referencia é texto 'AAAA-MM-DD'
	rows, err = db.Query(`SELECT COALESCE(numero_instalacao,''), COALESCE(LEFT(mes_referencia,7),''),
		COALESCE(DATE_FORMAT(data_vencimento,'%d/%m/%Y'),''), COALESCE(distribuidora,''), COALESCE(nome_cliente,''),
		COALESCE(kwh_total,0), COALESCE(NULLIF(valor_total_fatura,0), valor_total_itens, 0), COALESCE(link_fatura,'')
		FROM FATURA_DADOS_EXTRAIDOS WHERE numero_instalacao IN `+in+` ORDER BY mes_referencia DESC LIMIT `+strconv.Itoa(maxFaturasUC), args...) // #nosec G202
	if err != nil {
		return nil, fmt.Errorf("faturas de energia: %w", err)
	}
	for rows.Next() {
		var f fatAchada
		var kwh float64
		if err := rows.Scan(&f.uc, &f.ref, &f.venc, &f.dist, &f.cliente, &kwh, &f.valor, &f.link); err != nil {
			leituras.Registrar("faturas de energia", err)
			continue
		}
		f.consumo = consumoBR(kwh, "kWh")
		add(f)
	}
	if err := fecharLinhas(rows, "faturas de energia"); err != nil {
		return nil, err
	}

	// Água
	rows, err = db.Query(`SELECT COALESCE(uc,''), COALESCE(DATE_FORMAT(mes_referencia,'%Y-%m'),''), COALESCE(concessionaria,''),
		COALESCE(consumo_m3,0), COALESCE(NULLIF(valor_total,0), rs_total_fat, 0), COALESCE(link_fatura,'')
		FROM FATURA_AGUA_DADOS WHERE uc IN `+in+` ORDER BY mes_referencia DESC LIMIT `+strconv.Itoa(maxFaturasUC), args...) // #nosec G202
	if err != nil {
		return nil, fmt.Errorf("faturas de água: %w", err)
	}
	for rows.Next() {
		var f fatAchada
		var m3 float64
		if err := rows.Scan(&f.uc, &f.ref, &f.dist, &m3, &f.valor, &f.link); err != nil {
			leituras.Registrar("faturas de água", err)
			continue
		}
		f.consumo, f.obs = consumoBR(m3, "m³"), "água"
		add(f)
	}
	if err := fecharLinhas(rows, "faturas de água"); err != nil {
		return nil, err
	}
	return out, nil
}

// valorOuVazio: 0 aqui é "não lido" ou fatura zerada por crédito; o valor certo está no PDF.
func valorOuVazio(v float64) string {
	if v == 0 {
		return ""
	}
	return brMoeda(v)
}

func consumoBR(v float64, un string) string {
	if v == 0 {
		return ""
	}
	return strings.TrimSuffix(brMoeda(v), ",00") + " " + un
}

func fecharLinhas(rows *sql.Rows, onde string) error {
	err := rows.Err()
	_ = rows.Close()
	if err != nil {
		leituras.Registrar(onde, err)
		return fmt.Errorf("%s: %w", onde, err)
	}
	return nil
}
