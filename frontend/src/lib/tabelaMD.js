// src/lib/tabelaMD.js
// Lê o resultado de um pedido (markdown) para a tela. Sem dependência de rede: coberto por tabelaMD.test.js.

// tabelaMD: título + 1ª tabela do resultado (a prévia; o Excel traz todas as abas).
export function tabelaMD(txt) {
  let titulo = '';
  let header = null;
  const rows = [];
  for (const ln of String(txt || '').split('\n')) {
    const t = ln.trim();
    if (!t) continue;
    if (t.startsWith('### ')) { if (header) break; continue; }
    if (t.startsWith('|')) {
      const cells = t.replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (!header) header = cells; else rows.push(cells);
    } else if (!titulo && !header) titulo = t;
  }
  return { titulo, header, rows };
}

export const ehLink = (v) => /^https?:\/\/[^\s"'<>]+$/i.test(String(v || '').trim());

const COL_PDF = 'Fatura (PDF)';

// faturasDoResultado: se o resultado é uma entrega de faturas, a lista {unidade, mes, vencimento, valor, link}; senão null.
export function faturasDoResultado(txt) {
  const { header, rows } = tabelaMD(txt);
  const iPdf = header ? header.indexOf(COL_PDF) : -1;
  if (iPdf < 0) return null;
  const col = (r, nome) => { const i = header.indexOf(nome); return i >= 0 ? (r[i] || '') : ''; };
  return rows.map((r) => ({
    unidade: col(r, 'Unidade'),
    mes: col(r, 'Mês de referência'),
    vencimento: col(r, 'Vencimento'),
    valor: col(r, 'Valor da fatura (R$)'),
    link: ehLink(r[iPdf]) ? r[iPdf] : null,
  }));
}

// textoDasFaturas: a entrega em markdown para o balão do chat (null se não for entrega de faturas).
export function textoDasFaturas(txt, max = 24) {
  const lista = faturasDoResultado(txt);
  if (!lista?.length) return null;
  const variasUnidades = new Set(lista.map((f) => f.unidade)).size > 1;
  const linhas = lista.slice(0, max).map((f) => {
    const partes = [`**${f.mes || 'mês não identificado'}**`];
    if (variasUnidades) partes.push(`unidade ${f.unidade}`);
    if (f.vencimento) partes.push(`vence ${f.vencimento}`);
    if (f.valor) partes.push(`R$ ${f.valor}`);
    partes.push(f.link ? `[abrir o PDF](${f.link})` : 'PDF ainda não publicado');
    return `- ${partes.join(' · ')}`;
  });
  const resto = lista.length - linhas.length;
  return `${tabelaMD(txt).titulo}\n\n${linhas.join('\n')}${resto > 0 ? `\n\n… e mais ${resto} no Excel do pedido.` : ''}`;
}
