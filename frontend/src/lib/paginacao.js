// src/lib/paginacao.js — fatia uma lista JÁ FILTRADA em páginas (09/12/2026).
// A busca e os filtros rodam ANTES, sobre a lista inteira; só a parte desenhada é paginada.
// Assim a busca acha o item em qualquer página e totais/exportação continuam somando tudo.

export const POR_PAGINA = 30;

// paginar: { itens, pagina, totalPaginas, inicio, fim, total }. pagina fora do intervalo é ajustada.
export function paginar(lista, pagina, porPagina = POR_PAGINA) {
  const arr = Array.isArray(lista) ? lista : [];
  const total = arr.length;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const p = Math.min(Math.max(1, Number(pagina) || 1), totalPaginas);
  const inicio = (p - 1) * porPagina;
  const itens = arr.slice(inicio, inicio + porPagina);
  return { itens, pagina: p, totalPaginas, inicio, fim: inicio + itens.length, total };
}
