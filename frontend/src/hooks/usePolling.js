// src/hooks/usePolling.js
// Consulta repetida que PARA quando a aba está escondida e atualiza ao voltar (se o prazo venceu).
// Também não empilha: se a consulta anterior ainda não terminou, pula a vez.
import { useEffect, useRef } from 'react';

export function usePolling(fn, ms, { ativo = true, jaAgora = false } = {}) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => {
    if (!ativo || !ms) return undefined;
    let ultimo = jaAgora ? 0 : Date.now();
    let rodando = false;
    const vez = async () => {
      if (rodando || document.hidden || Date.now() - ultimo < ms - 50) return;
      rodando = true;
      ultimo = Date.now();
      try { await ref.current(); } catch (e) { console.warn('usePolling', e); } finally { rodando = false; }
    };
    if (jaAgora) vez();
    const t = setInterval(vez, ms);
    document.addEventListener('visibilitychange', vez);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vez); };
  }, [ms, ativo, jaAgora]);
}

export default usePolling;
