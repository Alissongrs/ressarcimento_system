// src/lib/tempoTela.js — mede quanto cada tela/aba levou para carregar e manda ao backend em lote (09/12/2026).
// O card "Telas mais lentas" (Tarefas do sistema) mostra o resumo. Medir nunca atrapalha a tela: erro de
// envio é ignorado e as medições ficam no máximo 50 por lote.
//
// Uso:  const fim = medirTela('auditoria', 'agua');  …carrega…  fim();   // ou fim(false) se deu erro

const LOTE_MAX = 50;
const ESPERA_MS = 20000;

let fila = [];
let timer = null;
let enviar = null; // (medicoes) => Promise; definido por configurarEnvio

export function configurarEnvio(fn) { enviar = fn; }

function nome(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
}

export function descarregar() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!fila.length || !enviar) return;
  const lote = fila.slice(0, LOTE_MAX);
  fila = fila.slice(LOTE_MAX);
  try { Promise.resolve(enviar(lote)).catch(() => {}); } catch { /* medir nunca quebra a tela */ }
  if (fila.length) descarregar();
}

function agendar() {
  if (fila.length >= LOTE_MAX) { descarregar(); return; }
  if (!timer) timer = setTimeout(descarregar, ESPERA_MS);
}

// medirTela devolve fim(ok = true); só a primeira chamada de fim conta.
export function medirTela(tela, aba = '', agora = () => performance.now()) {
  const t = nome(tela);
  const a = nome(aba);
  const ini = agora();
  let feito = false;
  return (ok = true) => {
    if (feito || !t) return;
    feito = true;
    fila.push({ tela: t, aba: a, ms: Math.max(0, Math.round(agora() - ini)), ok: !!ok });
    agendar();
  };
}

// só para os testes
export function _fila() { return fila; }
export function _limpar() { fila = []; if (timer) { clearTimeout(timer); timer = null; } }
