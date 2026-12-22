// src/hooks/useDebounce.js — devolve o valor só depois que ele para de mudar por `ms`.
import { useEffect, useState } from 'react';

export function useDebounce(valor, ms = 350) {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}
