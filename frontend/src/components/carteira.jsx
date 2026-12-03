import React, { useEffect, useMemo, useState } from 'react';
import apiClient from '../services/apiClient';

// Carteira da Auditoria de Faturas (03/12/2026). As abas da auditoria mostram OPORTUNIDADES de ressarcimento:
// quando a unidade + mês de referência do apontamento já tem processo/requisição, ele passa a ser CARTEIRA —
// a linha mostra o nº do processo e o valor sai do total lá em cima.
// Backend: GET /api/v1/carteira/ucs (UC do processo, uc_atual = número novo e UC da requisição; meses do
// período da irregularidade + faturas anexadas).

export const ucDig = (v) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');

// mês da linha em "AAAA-MM": aceita AAAA-MM(-DD), MM/AAAA, AAAAMM
export const mesYM = (m) => {
  const s = String(m ?? '').trim();
  let x = s.match(/^(\d{4})-(\d{1,2})/);
  if (x) return `${x[1]}-${x[2].padStart(2, '0')}`;
  x = s.match(/^(\d{1,2})\/(\d{4})/);
  if (x) return `${x[2]}-${x[1].padStart(2, '0')}`;
  x = s.match(/^(\d{4})(\d{2})$/);
  if (x) return `${x[1]}-${x[2]}`;
  return '';
};

let _cache = null; // uma carga por sessão de tela, compartilhada entre as abas
let _promessa = null;
function buscarCarteira() {
  if (_cache && Date.now() - _cache.em < 5 * 60 * 1000) return Promise.resolve(_cache.itens);
  if (!_promessa) {
    _promessa = apiClient.get('/api/v1/carteira/ucs')
      .then(({ data }) => { _cache = { em: Date.now(), itens: data?.itens || [] }; return _cache.itens; })
      .finally(() => { _promessa = null; });
  }
  return _promessa;
}

// useCarteira() → { pronto, porUC, procurar(uc, mes) → { processos: [...], noMes: bool } }
export function useCarteira() {
  const [itens, setItens] = useState(_cache?.itens || null);
  useEffect(() => {
    let vivo = true;
    buscarCarteira().then((x) => { if (vivo) setItens(x); }).catch(() => { if (vivo) setItens([]); });
    return () => { vivo = false; };
  }, []);
  return useMemo(() => {
    const porUC = new Map();
    (itens || []).forEach((it) => (it.ucs || []).forEach((u) => {
      if (!porUC.has(u)) porUC.set(u, []);
      porUC.get(u).push(it);
    }));
    const procurar = (uc, mes) => {
      const procs = porUC.get(ucDig(uc)) || [];
      const ym = mesYM(mes);
      // requisição rejeitada aparece na linha (marcada), mas não é carteira: o mês continua oportunidade
      const noMes = !!ym && procs.some((p) => !(p.tipo === 'requisicao' && p.rejeitado) && (p.meses || []).includes(ym));
      return { processos: procs, noMes };
    };
    return { pronto: itens !== null, porUC, procurar };
  }, [itens]);
}

// Separa as linhas em oportunidade × carteira. getUC/getMes/getValor leem a linha.
export function dividirCarteira(linhas, carteira, getUC, getMes, getValor) {
  let valorOp = 0; let valorCart = 0; let nCart = 0;
  (linhas || []).forEach((r) => {
    const v = Number(getValor(r)) || 0;
    if (carteira.procurar(getUC(r), getMes(r)).noMes) { valorCart += v; nCart += 1; } else valorOp += v;
  });
  return { valorOp, valorCart, nCart };
}

// Texto de busca da aba: unidade, concessionária e cliente (+ nº do processo, que aparece na linha)
export const casaBusca = (q, ...campos) => {
  const t = String(q || '').trim().toLowerCase();
  if (!t) return true;
  const alvo = campos.map((c) => String(c ?? '')).join(' ').toLowerCase();
  const tDig = ucDig(t);
  return alvo.includes(t) || (tDig.length >= 4 && campos.some((c) => ucDig(c).includes(tDig)));
};

export function BarraBusca({ valor, onChange, placeholder = 'buscar unidade, concessionária ou cliente', className = '' }) {
  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <span className="absolute left-2 opacity-50 text-xs pointer-events-none">🔍</span>
      <input value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="pl-7 pr-6 py-1 rounded border border-[var(--cpv2-border)] bg-transparent text-xs min-w-[280px]" />
      {valor && <button type="button" onClick={() => onChange('')} className="absolute right-2 text-xs opacity-60" title="limpar">✕</button>}
    </div>
  );
}

// Célula "Processo": nº do processo/requisição da UC + status. Em destaque quando cobre o mês (= carteira);
// apagado quando é de outro período. Rejeitado (requisição rejeitada, processo indeferido/cancelado) sempre
// aparece em vermelho com o status — requisição rejeitada não tira o valor do total.
const rotuloRejeitado = (p) => (p.tipo === 'requisicao' ? 'requisição rejeitada'
  : /cancel/i.test(p.status || '') ? 'processo cancelado' : 'processo indeferido');

export function CelulaProcesso({ carteira, uc, mes }) {
  const { processos, noMes } = carteira.procurar(uc, mes);
  if (!processos.length) return <span className="opacity-40">—</span>;
  const ym = mesYM(mes);
  return (
    <div className="flex flex-col gap-0.5" onClick={(e) => e.stopPropagation()}>
      {processos.slice(0, 3).map((p) => {
        const doMes = !!ym && (p.meses || []).includes(ym);
        const cobre = doMes && !(p.tipo === 'requisicao' && p.rejeitado);
        const dica = `${p.tipo === 'processo' ? 'Processo' : 'Requisição'} ${p.codigo}${p.status ? ` · ${p.status}` : ''}
`
          + `${p.cliente || ''}${p.concessionaria ? ` · ${p.concessionaria}` : ''}
`
          + `Estimado: ${Number(p.estimado || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
`
          + `Meses: ${(p.meses || []).map((m) => `${m.slice(5)}/${m.slice(0, 4)}`).join(', ') || '—'}
`
          + (cobre ? 'Cobre este mês: em carteira, fora do total de oportunidades'
            : doMes ? 'Requisição rejeitada: este mês continua como oportunidade'
              : 'Outro período: este mês continua como oportunidade');
        const cls = `whitespace-nowrap ${cobre ? 'font-semibold' : ''} ${p.rejeitado ? 'text-[var(--danger)]' : 'text-[var(--accent)]'} ${doMes ? '' : 'opacity-50'}`;
        return (
          <a key={`${p.tipo}${p.id_processo}`} href={p.tipo === 'processo' ? `/processos/${p.id_processo}` : '/Requisicoes'}
            target="_blank" rel="noreferrer" title={dica} className={cls}>
            {p.codigo}{cobre ? ' ✓' : ''}
            {p.rejeitado
              ? <span className="ml-1 text-[10px] font-semibold">✗ {rotuloRejeitado(p)}</span>
              : p.status ? <span className="ml-1 text-[10px] opacity-70 font-normal">{p.status}</span> : null}
          </a>
        );
      })}
      {processos.length > 3 && <span className="opacity-50">+{processos.length - 3}</span>}
      {!noMes && processos.some((p) => !(p.meses || []).includes(mesYM(mes))) && <span className="text-[10px] opacity-50">outro período</span>}
    </div>
  );
}
