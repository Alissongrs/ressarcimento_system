package handlers

// Resposta do chat de perguntas ENQUANTO é escrita (22/12/2026).
//
// POST /chat/processos/stream recebe o mesmo corpo de /chat/processos e devolve eventos:
//   delta {"t":"..."}                pedaço do texto
//   fim   {"answer":"...","context"} resposta completa (a tela troca o rascunho por ela)
//   erro  {"error":"..."}
// O /chat/processos continua igual: é o caminho de reserva da tela.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

func ChatProcessosStreamHandler(c *gin.Context) {
	var req processoChatRequest
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Question) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "question obrigatória"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 90*time.Second)
	defer cancel()
	prepararSSE(c)
	enviarSSE(c, "open", []byte(`{"ok":true}`))

	sysPrompt, ctxData := promptChatProcessos(c, req.Question)
	enviou := false
	answer, err := callAisureOpenAIStream(ctx, req.History, req.Question, sysPrompt, func(t string) {
		enviou = true
		b, _ := json.Marshal(gin.H{"t": t})
		enviarSSE(c, "delta", b)
	})
	if err != nil && !enviou && ctx.Err() == nil {
		// falhou antes da 1ª palavra → tenta o caminho sem streaming (que tem novas tentativas)
		answer, err = callAisureOpenAI(ctx, req.History, req.Question, "", sysPrompt)
	}
	if err != nil {
		b, _ := json.Marshal(gin.H{"error": "IA indisponível: " + err.Error()})
		enviarSSE(c, "erro", b)
		return
	}
	registrarChatLog(c, req.Question, answer)
	b, err := json.Marshal(processoChatResponse{Answer: answer, Context: ctxData})
	if err != nil {
		b, _ = json.Marshal(processoChatResponse{Answer: answer})
	}
	enviarSSE(c, "fim", b)
}

// callAisureOpenAIStream é callAisureOpenAI com stream=true; chama onDelta a cada pedaço.
func callAisureOpenAIStream(ctx context.Context, history []aisureMsg, question, sysPrompt string, onDelta func(string)) (string, error) {
	model := aisureOpenAIModel()
	msgs := []aisureMsg{{Role: "system", Content: sysPrompt}}
	for _, h := range history {
		if r := strings.ToLower(strings.TrimSpace(h.Role)); r == "user" || r == "assistant" {
			msgs = append(msgs, aisureMsg{Role: r, Content: h.Content})
		}
	}
	msgs = append(msgs, aisureMsg{Role: "user", Content: question})
	body := map[string]any{"model": model, "messages": msgs, "stream": true, aisureTokensKey(model): 1024}
	if aisureSupportsTemperature(model) {
		body["temperature"] = 0.3
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, openAIBase()+"/v1/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+openAIKey())
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	resp, err := (&http.Client{}).Do(req) // o prazo é o do ctx: um timeout do cliente cortaria o texto no meio
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("openai status %d", resp.StatusCode)
	}
	return lerDeltasOpenAI(resp.Body, onDelta)
}

// lerDeltasOpenAI lê "data: {...}" até "[DONE]". Fim sem [DONE] = resposta cortada.
func lerDeltasOpenAI(r io.Reader, onDelta func(string)) (string, error) {
	var tudo strings.Builder
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		dado, ok := strings.CutPrefix(sc.Text(), "data:")
		if !ok {
			continue
		}
		if dado = strings.TrimSpace(dado); dado == "[DONE]" {
			if s := strings.TrimSpace(tudo.String()); s != "" {
				return s, nil
			}
			return "", fmt.Errorf("sem resposta do modelo")
		}
		var ev struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal([]byte(dado), &ev) != nil {
			continue
		}
		if ev.Error != nil {
			return "", fmt.Errorf("openai: %s", ev.Error.Message)
		}
		if len(ev.Choices) > 0 && ev.Choices[0].Delta.Content != "" {
			tudo.WriteString(ev.Choices[0].Delta.Content)
			onDelta(ev.Choices[0].Delta.Content)
		}
	}
	if err := sc.Err(); err != nil {
		return "", err
	}
	return "", fmt.Errorf("resposta interrompida")
}
