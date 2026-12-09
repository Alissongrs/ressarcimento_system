// src/components/chat/tempoPedido.js — tempo médio por tipo de pedido (guardado no navegador) e etapas da pergunta,
// usados pela barra de andamento do chat da equipe (ProgressoPedido.jsx).

// ── Andamento do pedido (barra "estimada"): o servidor não informa o progresso, então as
// ETAPAS vêm do que foi perguntado e o avanço segue o TEMPO MÉDIO real desse tipo de pedido
// (medido no uso, guardado no navegador). Só chega a 100% quando a resposta chega.
const TEMPO_KEY = 'sure_tempo_medio_v1';
const TEMPO_PADRAO = { qa: 7000, sr: 60000 };
export function tempoMedio(tipo) {
  try { const t = JSON.parse(localStorage.getItem(TEMPO_KEY) || '{}'); return t[tipo] || TEMPO_PADRAO[tipo] || 8000; }
  catch { return TEMPO_PADRAO[tipo] || 8000; }
}
export function registrarTempo(tipo, ms) {
  if (!(ms > 300)) return;
  try {
    const t = JSON.parse(localStorage.getItem(TEMPO_KEY) || '{}');
    t[tipo] = Math.round(t[tipo] ? t[tipo] * 0.7 + ms * 0.3 : ms); // média móvel
    localStorage.setItem(TEMPO_KEY, JSON.stringify(t));
  } catch { /* ignore */ }
}
export function etapasDaPergunta(q) {
  const n = String(q || '').toLowerCase();
  const e = ['Entendendo o pedido…'];
  if (/e-?mail|caixa de entrada|respond|resposta|assunto|chegou|chegaram/.test(n)) e.push('Consultando a caixa de e-mails…');
  if (/meta|objetivo|quanto falta|percentual/.test(n)) e.push('Calculando o repasse e a meta…');
  if (/prazo|vencid|vence|atras|sla/.test(n)) e.push('Verificando os prazos por concessionária…');
  if (/processo|pr-\d|\buc\b|unidade/.test(n)) e.push('Buscando os processos…');
  if (e.length === 1) e.push('Consultando os dados dos processos…');
  e.push('Escrevendo a resposta…');
  return e;
}
