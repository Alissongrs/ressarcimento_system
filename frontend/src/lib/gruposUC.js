// src/lib/gruposUC.js — apontamentos da Auditoria agrupados por unidade e requisição de vários meses (23/12/2026).

const SEM = [];
export const ymDe = (m) => { const x = String(m ?? '').match(/^(\d{4})-(\d{2})/); return x ? `${x[1]}-${x[2]}` : ''; };

// mesma UC em empresas diferentes não é a mesma unidade; sem UC a fatura fica sozinha
export const chaveUC = (a) => {
  const uc = String(a?.uc ?? '').trim();
  return uc ? `${a.cod_empresa ?? ''}|${uc}` : `id|${a?.id}`;
};

const uniao = (itens, campo) => [...new Set(itens.flatMap((a) => a[campo] || SEM))].sort();

function montar(chave, itens, valorDe) {
  const porMes = [...itens].sort((x, y) => String(y.mes_referencia || '').localeCompare(String(x.mes_referencia || '')));
  // representante = o de maior valor: é o que abre ao clicar na linha
  const rep = itens.reduce((m, a) => (valorDe(a) > valorDe(m) ? a : m), itens[0]);
  return {
    chave, rep, itens: porMes, n: itens.length,
    valor: itens.reduce((s, a) => s + (Number(valorDe(a)) || 0), 0),
    desvio: Math.max(...itens.map((a) => Number(a.desvio_pct) || 0)),
    fichas: uniao(itens, 'fichas'), alertas: uniao(itens, 'alertas'),
    mesIni: ymDe(porMes[porMes.length - 1]?.mes_referencia), mesFim: ymDe(porMes[0]?.mes_referencia),
  };
}

// agrupar=false devolve um grupo por fatura, para a tela desenhar as duas visões do mesmo jeito
export function agruparPorUC(linhas, valorDe, agrupar = true) {
  if (!agrupar) return (linhas || SEM).map((a) => montar(`id|${a.id}`, [a], valorDe));
  const m = new Map();
  (linhas || SEM).forEach((a) => {
    const k = chaveUC(a);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(a);
  });
  return [...m].map(([k, itens]) => montar(k, itens, valorDe));
}

const VALOR_ORDEM = {
  empresa: (g) => String(g.rep.empresa || g.rep.cod_empresa || ''),
  distribuidora: (g) => String(g.rep.distribuidora || ''),
  uc: (g) => String(g.rep.uc || ''),
  mes: (g) => g.mesFim,
  desvio: (g) => g.desvio,
  valor: (g) => g.valor,
};
export function ordenarGrupos(grupos, { col, dir }) {
  const f = VALOR_ORDEM[col] || VALOR_ORDEM.valor;
  const s = dir === 'asc' ? 1 : -1;
  return [...grupos].sort((a, b) => {
    const x = f(a); const y = f(b);
    const c = typeof x === 'string' ? x.localeCompare(y, 'pt-BR', { numeric: true }) : x - y;
    return c * s || b.valor - a.valor;
  });
}

// filtros que vieram da lista detalhada: período, valor, desvio e segmento (vazio = não filtra)
export function passaFiltros(a, f, valor) {
  const ym = ymDe(a.mes_referencia);
  if (f.de && (!ym || ym < f.de)) return false;
  if (f.ate && (!ym || ym > f.ate)) return false;
  if (f.valorMin !== '' && f.valorMin != null && valor < Number(f.valorMin)) return false;
  if (f.valorMax !== '' && f.valorMax != null && valor > Number(f.valorMax)) return false;
  if (f.desvioMin !== '' && f.desvioMin != null && (Number(a.desvio_pct) || 0) < Number(f.desvioMin)) return false;
  const seg = a.segmentos || SEM;
  if (f.segmento === 'demais') return seg.length === 0;
  return !f.segmento || f.segmento === 'todos' || seg.includes(f.segmento);
}

// cor da linha pela nota do analista
export function corDaNota(obs) {
  const t = String(obs || '');
  if (/VERDADEIRO/i.test(t)) return 'ouro';
  if (/(DENTRO DA RESOLU|SEM M[ÉE]DIA)/i.test(t)) return 'azul';
  return '';
}

// ["2025-03", "2025-01", "2025-03"] → [{mes:"01",ano:"2025"},{mes:"03",ano:"2025"}]
export function periodosDosMeses(meses) {
  return [...new Set((meses || SEM).map(ymDe).filter(Boolean))].sort().map((m) => ({ mes: m.slice(5), ano: m.slice(0, 4) }));
}
