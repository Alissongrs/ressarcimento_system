// src/lib/avisarErro.js
// Uma falha que a pessoa precisa saber vira um aviso na tela (App.jsx escuta 'app:aviso').
// Falha de fundo, que se resolve sozinha na próxima tentativa, usa registrarFalha: só no console.
const REPETIR_APOS_MS = 15000;
const ultimos = new Map();

/** Motivo legível: a mensagem do servidor, senão o tipo da falha. */
export function motivoDaFalha(e) {
  const d = e?.response?.data;
  const doServidor = (typeof d?.error === 'string' && d.error) || d?.error?.message || d?.message;
  if (doServidor) return String(doServidor);
  const st = e?.response?.status;
  if (st === 403) return 'sem permissão';
  if (st === 404) return 'não encontrado';
  if (st >= 500) return 'erro no servidor';
  if (e?.code === 'ECONNABORTED') return 'o servidor demorou demais para responder';
  if (e?.request || e?.code === 'ERR_NETWORK') return 'sem conexão com o servidor';
  return '';
}

const cancelada = (e) => e?.name === 'AbortError' || e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED';

export function registrarFalha(oQue, e) {
  if (!cancelada(e)) console.warn(oQue, e?.response?.status || '', e?.message || e || '');
}

/** Mostra o aviso. O mesmo texto não se repete por 15 s; sessão expirada (401) já tem tela própria. */
export function avisarErro(oQue, e, agora = Date.now()) {
  if (cancelada(e)) return false;
  registrarFalha(oQue, e);
  if (e?.response?.status === 401) return false;
  const motivo = motivoDaFalha(e);
  const texto = motivo ? `${oQue} (${motivo})` : oQue;
  if (agora - (ultimos.get(texto) ?? -Infinity) < REPETIR_APOS_MS) return false;
  ultimos.set(texto, agora);
  globalThis.window?.dispatchEvent(new CustomEvent('app:aviso', { detail: { type: 'error', text: texto } }));
  return true;
}

/** Mensagem comum (sucesso/informação) no mesmo aviso da tela. */
export function mostrarAviso({ type = 'info', text }) {
  globalThis.window?.dispatchEvent(new CustomEvent('app:aviso', { detail: { type, text } }));
}
