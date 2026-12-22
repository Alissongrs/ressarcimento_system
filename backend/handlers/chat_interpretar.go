package handlers

// Camada de INTERPRETAÇÃO dos chats (Assistente do solicitante e chat da equipe).
//
// Antes, a tela decidia o tipo do pedido por palavras-chave e o worker recebia só a última
// frase, sem a conversa. Resultado (levantamento de 08/12/2026): "me retorna em excel" chegou
// sem saber de qual cliente; "apenas as unidades Em análise" teve o filtro ignorado; "criar
// nova solicitação" (abrir requisição) virou pedido de relatório.
//
// Aqui um modelo pequeno da OpenAI lê a frase + as últimas mensagens e devolve o pedido
// ESTRUTURADO: a intenção, o pedido reescrito completo (com o contexto da conversa e os
// filtros explícitos) e, se faltar algo, uma pergunta de esclarecimento. Não grava nada e
// não decide execução: quem executa continua sendo o fluxo de sempre (consultas rápidas,
// FT_SOLICITACOES + worker, aprovação do gestor). Se a OpenAI falhar, devolve ok=false e a
// tela cai no caminho antigo (palavras-chave) — o chat nunca para por causa desta camada.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// Modelo fixo (mesmo padrão do agente de recepção): barato e rápido para classificar/reescrever.
const chatInterpretarModel = "gpt-4o-mini"

type chatInterpretarMsg struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// ChatInterpretacao é o pedido estruturado devolvido à tela.
type ChatInterpretacao struct {
	Intencao          string   `json:"intencao"`
	PedidoReescrito   string   `json:"pedido_reescrito"`
	Numero            string   `json:"numero"`
	Cliente           string   `json:"cliente"`
	Concessionaria    string   `json:"concessionaria"`
	Filtros           []string `json:"filtros"`
	Formato           string   `json:"formato"`
	PrecisaEsclarecer bool     `json:"precisa_esclarecer"`
	Pergunta          string   `json:"pergunta"`
	Opcoes            []string `json:"opcoes"`
}

var chatIntencoesValidas = map[string]bool{
	"abrir_requisicao": true, "consulta_processo": true, "resumo_cliente": true,
	"tempo_medio": true, "relatorio": true, "alteracao": true, "pergunta": true,
	"saudacao": true, "outro": true, "fatura": true,
}

const chatInterpretarSystem = `Você é a camada de interpretação do chat do SURE, um sistema de ressarcimento de
energia elétrica. Os usuários pedem coisas em linguagem livre, curta e às vezes com erros de digitação.
Sua tarefa: entender o que a pessoa quer AGORA, usando a conversa anterior como contexto, e devolver
um JSON estrito. Você NÃO responde ao usuário e NÃO executa nada.

Conceitos do sistema:
- Requisição: pedido de abertura de um caso de ressarcimento para uma UC (unidade consumidora). Ela é
  aberta num FORMULÁRIO próprio da tela ("Abrir nova requisição"), nunca pelo chat.
- Processo: o caso depois de aprovado; tem número, cliente, concessionária (distribuidora), etapa,
  instância, status (ex.: Em análise, Deferido, Indeferido, Encerrado), deferimento e valores.
- Cliente: empresa atendida (ex.: Hospital Israelita Albert Einstein, Claro, Via Varejo).

Intenções possíveis (campo "intencao"):
- "abrir_requisicao": quer criar/abrir/cadastrar uma requisição ou "nova solicitação" de ressarcimento
  (ex.: "criar", "criar nova solicitação", "quero abrir uma requisição", "cadastrar UC nova").
- "consulta_processo": quer ver um processo/requisição específico (andamento, movimentações) e informou
  ou já tinha informado o número.
- "resumo_cliente": quer um resumo/visão geral de UM cliente na tela, sem filtros nem planilha.
- "tempo_medio": quer o tempo médio de deferimento de uma concessionária.
- "relatorio": quer uma lista, planilha, Excel ou relatório (com ou sem filtros), ou um levantamento
  que precisa consultar a base.
- "fatura": quer a FATURA (conta de luz/energia/água, 2ª via, PDF) de uma unidade consumidora, de um ou
  mais meses (ex.: "preciso da fatura de 08, 09 e 10/2026 da unidade 123", "me manda as contas da UC X",
  "e a de novembro?" depois de um pedido de fatura). O que a pessoa quer receber é o PDF. NUNCA classifique
  como "relatorio" nem escreva a palavra "relatório" no pedido reescrito: escreva "Faturas em PDF da unidade
  <número> de <meses>". Se a UC tiver número antigo e novo, mantenha os dois. Se faltar o número da unidade
  e a conversa não disser qual é, use precisa_esclarecer=true e pergunte a unidade e os meses.
- "alteracao": quer MUDAR dados (mover etapa, atualizar valor, inserir histórico, corrigir campo).
- "pergunta": dúvida sobre processos/dados que se responde em texto.
- "saudacao": só cumprimentou/agradeceu.
- "outro": nada acima.

Regras para "pedido_reescrito" (o que mais importa):
- Reescreva o pedido COMPLETO e autossuficiente, em português, como se fosse a única mensagem: inclua o
  cliente, o nº do processo, a concessionária e o período que vieram de mensagens anteriores quando a
  frase atual depende deles (ex.: "me retorna em excel" logo após um resumo do Albert Einstein →
  "Relatório em Excel de todos os processos do cliente Hospital Israelita Albert Einstein").
- Deixe EXPLÍCITO todo filtro pedido (status, etapa, instância, período, concessionária, UC): ex.
  "somente os processos com status Em análise". Não invente filtro que a pessoa não pediu.
- Copie números (processo, UC, valores, datas) EXATAMENTE como escritos. Nunca arredonde nem troque.
- Não acrescente explicações; só o pedido.

Demais campos: "numero" (nº do processo/requisição, só dígitos, ou ""), "cliente", "concessionaria",
"filtros" (lista de frases curtas), "formato" ("excel", "tela" ou "").
"precisa_esclarecer" = true SÓ quando é impossível saber o que a pessoa quer mesmo com a conversa
(ex.: "me manda" sem nada antes). Aí "pergunta" é uma pergunta curta e amigável e "opcoes" tem de 2 a 4
respostas prováveis. Caso contrário, "pergunta" = "" e "opcoes" = [].

Responda SOMENTE o JSON:
{"intencao":"","pedido_reescrito":"","numero":"","cliente":"","concessionaria":"","filtros":[],
 "formato":"","precisa_esclarecer":false,"pergunta":"","opcoes":[]}`

// InterpretarChat — POST /api/v1/chat/interpretar
// { "mensagem": "...", "historico": [{role, content}], "modo": "assistente"|"equipe" }
// → { ok: true, ...ChatInterpretacao } ou { ok: false, erro } (a tela usa o caminho antigo).
func InterpretarChat(c *gin.Context) {
	var body struct {
		Mensagem  string               `json:"mensagem"`
		Historico []chatInterpretarMsg `json:"historico"`
		Modo      string               `json:"modo"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Mensagem) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "erro": "mensagem vazia"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Second)
	defer cancel()
	t0 := time.Now()
	it, err := interpretarChatIA(ctx, body.Mensagem, body.Historico, body.Modo)
	registrarInterpretacao(c, body.Modo, body.Mensagem, it, err, time.Since(t0))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"ok": false, "erro": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok": true, "intencao": it.Intencao, "pedido_reescrito": it.PedidoReescrito,
		"numero": it.Numero, "cliente": it.Cliente, "concessionaria": it.Concessionaria,
		"filtros": it.Filtros, "formato": it.Formato, "precisa_esclarecer": it.PrecisaEsclarecer,
		"pergunta": it.Pergunta, "opcoes": it.Opcoes,
	})
}

func interpretarChatIA(ctx context.Context, msg string, hist []chatInterpretarMsg, modo string) (*ChatInterpretacao, error) {
	apiKey := os.Getenv("OPENAI_API_KEY")
	if apiKey == "" {
		return nil, fmt.Errorf("OPENAI_API_KEY não definido")
	}
	// só as últimas 10 mensagens, cada uma curta (cartões grandes viram resumo na tela)
	if len(hist) > 10 {
		hist = hist[len(hist)-10:]
	}
	var conv strings.Builder
	for _, h := range hist {
		t := strings.TrimSpace(h.Content)
		if t == "" {
			continue
		}
		if r := []rune(t); len(r) > 600 {
			t = string(r[:600]) + "…"
		}
		quem := "Sistema"
		if h.Role == "user" || h.Role == "me" {
			quem = "Usuário"
		}
		conv.WriteString(quem + ": " + t + "\n")
	}
	perfil := "analista/gestor da equipe (pode pedir alterações, que passam por aprovação)"
	if modo == "assistente" {
		perfil = "solicitante (só consulta e repassa ao cliente; não altera dados, mas pode abrir requisição no formulário)"
	}
	user := "Perfil de quem escreve: " + perfil + "\n\nConversa anterior (mais antiga primeiro):\n"
	if conv.Len() == 0 {
		user += "(nenhuma)\n"
	} else {
		user += conv.String()
	}
	user += "\nMensagem atual do usuário: " + strings.TrimSpace(msg)

	reqBody := map[string]any{
		"model": chatInterpretarModel,
		"messages": []map[string]string{
			{"role": "system", "content": chatInterpretarSystem},
			{"role": "user", "content": user},
		},
		"temperature":     0,
		"response_format": map[string]string{"type": "json_object"},
	}
	buf, _ := json.Marshal(reqBody)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.openai.com/v1/chat/completions", bytes.NewReader(buf))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Error map[string]any `json:"error"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("openai %d", resp.StatusCode)
	}
	if len(out.Choices) == 0 {
		return nil, fmt.Errorf("sem resposta da OpenAI")
	}
	var it ChatInterpretacao
	if err := json.Unmarshal([]byte(out.Choices[0].Message.Content), &it); err != nil {
		return nil, fmt.Errorf("resposta da IA não é JSON válido")
	}
	it.Intencao = strings.ToLower(strings.TrimSpace(it.Intencao))
	if !chatIntencoesValidas[it.Intencao] {
		it.Intencao = "outro"
	}
	it.PedidoReescrito = strings.TrimSpace(it.PedidoReescrito)
	if it.PedidoReescrito == "" {
		it.PedidoReescrito = strings.TrimSpace(msg)
	}
	it.Numero = strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, it.Numero)
	if it.Filtros == nil {
		it.Filtros = []string{}
	}
	if it.Opcoes == nil {
		it.Opcoes = []string{}
	}
	if it.PrecisaEsclarecer && strings.TrimSpace(it.Pergunta) == "" {
		it.PrecisaEsclarecer = false
	}
	return &it, nil
}
