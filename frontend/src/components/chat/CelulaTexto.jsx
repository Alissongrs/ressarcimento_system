import React from 'react';
import { ehLink } from '../../lib/tabelaMD.js';

// Célula de resultado: endereço vira "Abrir PDF"; o resto fica como texto.
export function CelulaTexto({ v }) {
  if (!ehLink(v)) return <>{v}</>;
  return (
    <a href={v} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent, #5CC8FF)', fontWeight: 600, whiteSpace: 'nowrap' }}>
      Abrir PDF
    </a>
  );
}
