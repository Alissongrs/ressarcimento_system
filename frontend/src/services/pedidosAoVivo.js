// src/services/pedidosAoVivo.js
// Aviso ao vivo dos pedidos do chat (GET /solicitacoes/stream). Uma conexão por aba, dividida entre
// os componentes. cb recebe {id, status}, ou {id: null} quando (re)conecta: releia tudo.
// Se a conexão cair, o navegador religa; se o servidor recusar, tenta de novo em 1 minuto. Quem usa
// mantém uma consulta espaçada como reserva.
import { resolveOrigin } from './sseClient.js';

const ouvintes = new Set();
let es = null;
let religar = null;

const avisar = (d) => ouvintes.forEach((cb) => { try { cb(d); } catch (e) { console.error('pedidosAoVivo', e); } });

function abrir() {
  if (es || !ouvintes.size || typeof EventSource === 'undefined') return;
  es = new EventSource(new URL('/api/v1/solicitacoes/stream', resolveOrigin()).toString(), { withCredentials: true });
  es.addEventListener('open', () => avisar({ id: null }));
  es.addEventListener('pedido', (ev) => {
    try { avisar(JSON.parse(ev.data)); } catch { /* evento incompleto: a consulta de reserva cobre */ }
  });
  es.onerror = () => {
    if (es?.readyState !== EventSource.CLOSED) return; // o navegador religa sozinho
    es = null;
    clearTimeout(religar);
    religar = setTimeout(abrir, 60000);
  };
}

export function ouvirPedidos(cb) {
  ouvintes.add(cb);
  abrir();
  return () => {
    ouvintes.delete(cb);
    if (ouvintes.size) return;
    clearTimeout(religar);
    es?.close();
    es = null;
  };
}
