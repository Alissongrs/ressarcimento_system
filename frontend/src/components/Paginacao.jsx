// src/components/Paginacao.jsx — barra "← Anterior · Página X de Y · Próxima →" (09/12/2026).
// Recebe o resultado de paginar() (src/lib/paginacao.js) e o setter da página.
import React from 'react';

export default function Paginacao({ pag, onPagina, rotulo = 'item(ns)' }) {
  if (!pag || pag.total === 0) return null;
  return (
    <div className="cpv2-pager">
      <button type="button" className="cpv2-btn cpv2-btn--sm" disabled={pag.pagina <= 1}
        onClick={() => onPagina(pag.pagina - 1)}>
        ← Anterior
      </button>
      <span className="cpv2-pager__info">
        Página {pag.pagina} de {pag.totalPaginas} · {pag.inicio + 1}–{pag.fim} de {pag.total.toLocaleString('pt-BR')} {rotulo}
      </span>
      <button type="button" className="cpv2-btn cpv2-btn--sm" disabled={pag.pagina >= pag.totalPaginas}
        onClick={() => onPagina(pag.pagina + 1)}>
        Próxima →
      </button>
    </div>
  );
}
