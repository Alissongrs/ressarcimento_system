// src/services/chatStream.js
// Pergunta ao chat com a resposta aparecendo enquanto é escrita (POST /chat/processos/stream).
// Se o servidor não aceitar o streaming, usa a resposta de uma vez só (/chat/processos).
import api, { getAuthToken } from './apiClient.js';
import { resolveOrigin } from './sseClient.js';
import { criarLeitorSSE } from '../lib/lerSSE.js';

export async function perguntarAoVivo({ question, history, signal, onTexto }) {
  const token = getAuthToken();
  let resp = null;
  try {
    resp = await fetch(new URL('/api/v1/chat/processos/stream', resolveOrigin()), {
      method: 'POST',
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ question, history }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
  }
  if (!resp?.ok || !resp.body) {
    const { data } = await api.post('/chat/processos', { question, history }, { signal, timeout: 60000 });
    return data;
  }
  let texto = '';
  let fim = null;
  let erro = null;
  const ler = criarLeitorSSE((tipo, dados) => {
    const d = JSON.parse(dados);
    if (tipo === 'delta') { texto += d.t; onTexto(texto); } else if (tipo === 'fim') fim = d; else if (tipo === 'erro') erro = d.error;
  });
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    ler(dec.decode(value, { stream: true }));
  }
  if (fim) return fim;
  throw new Error(erro || 'A resposta foi interrompida. Tente novamente.');
}
