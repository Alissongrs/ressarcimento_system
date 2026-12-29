import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { medirTela } from '../lib/tempoTela';
import * as XLSX from 'xlsx';
import apiClient from '../services/apiClient';
import ModalFaturaMontada from './ModalFaturaMontada';
import { RegrasModal } from './UsinasPanel';
import { abrirDossie } from './dossieApontamento';
import { useCarteira, dividirCarteira, casaBusca, BarraBusca, CelulaProcesso } from './carteira';
import Paginacao from './Paginacao';
import { paginar } from '../lib/paginacao';
import { useNavigate } from 'react-router-dom';
import { EncaminharPopup } from '../pages/analiseDesvio/AcoesDaLinha.jsx';
import { agruparPorUC, chaveUC, ordenarGrupos, passaFiltros, corDaNota } from '../lib/gruposUC';

// ⚡ Aba ENERGIA da Auditoria de Faturas no formato da aba Usinas (FATURA_DADOS_EXTRAIDOS).
// Backend: GET /api/v1/energia/apontamentos — motor F01–F05 + regras do botão ⚙ Regras (conjunto "energia":
// tarifa/bandeira homologada da ANEEL e CIP comparada entre UCs) + rejeição POR REGRA. Lê ~160 mil faturas:
// o cálculo roda em segundo plano e a tela consulta até ficar pronto.
// A tela mostra exatamente o que as regras MARCADAS no botão Regras acharam (o motor F01–F05 só se marcado) —
// uma linha por fatura: regras com erro, com alerta, o resumo do que foi encontrado e o valor envolvido.
// Clique na linha: abre a fatura completa (rejeitar, encaminhar, requisição — inclusive de vários meses da UC).
// 23/12/2026: única visão da Energia e da Acer. Vieram da lista detalhada (retirada): agrupar por UC, ordenação,
// filtros de período/valor/desvio/segmento, cor pela nota do analista, Art. 113, encaminhar e troca de mês no modal.

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v, d = 0) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: d });
const mesBR = (m) => (m && m.length >= 7 ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : m || '—');
const pdfLink = (l) => String(l || '').replace(/\.json$/i, '');
const SEM = [];

const FICHA_ROT = {
  F01: 'leitura × constante ≠ consumo', F02: 'consumo acima da média', F03: 'faturamento pela média',
  F04: 'consumo zerado/estimado', F05: 'quebra de leitura', F28: 'tarifa acima da homologada',
  F41: 'bandeira diferente da oficial', F42: 'valor da bandeira acima do homologado', F51: 'CIP fora da faixa do município',
  F58: 'TUSD de geração', F13: 'ativo zero com reativo/demanda', F14: 'leitura atual menor que a anterior',
  F15: 'FP ≥ 0,92 com UFER cobrada', F17: 'Grupo B com reativo', F27: 'Grupo B com demanda', F35: 'total acima da nota fiscal (SEFAZ)',
  F36: 'item acima de quantidade × tarifa', F52: 'CIP cobrada em dobro', F53: 'injeção abaixo do histórico',
  F54: 'saldo de créditos não fecha', F55: 'saldo de créditos não usado',
  F06: 'fatura sem leitura do medidor', F07: 'virada do medidor', F08: 'troca de medidor',
  F33: 'ciclo abaixo de 15 dias', F34: 'ciclo acima do máximo', F57: 'disponibilidade + Fio B',
};

// base: 'energia' (FATURA_DADOS_EXTRAIDOS) ou 'acer' (FATURA_ACER_DADOS_EXTRAIDOS) — mesma tela, endpoint e conjunto de regras próprios
const BASES = {
  energia: { url: '/api/v1/energia/apontamentos', titulo: 'faturas de energia', cor: '#7c6f9c', aba: 'Energia',
    carregando: 'Calculando as regras nas ~160 mil faturas de energia… (leva 1–2 minutos; a tela atualiza sozinha)' },
  acer: { url: '/api/v1/acer/painel', titulo: 'faturas da Acer', cor: '#c2410c', aba: 'Acer',
    carregando: 'Calculando as regras nas ~68 mil faturas da Acer… (leva uns 2 minutos; a tela atualiza sozinha)' },
};

function Card({ titulo, valor, sub, cor }) {
  return (
    <div className="rounded-lg p-3 border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] min-w-[170px]">
      <div className="text-[11px] opacity-60">{titulo}</div>
      <div className="text-lg font-bold" style={{ color: cor || 'var(--cpv2-text)' }}>{valor}</div>
      {sub && <div className="text-[11px] opacity-60">{sub}</div>}
    </div>
  );
}

// valor do apontamento: achados com ERRO + a estimativa do F02 quando ele apontou
const valorAp = (a) => (a.valor_outras_regras || 0) + ((a.fichas || SEM).includes('F02') ? a.estimativa_f02 || 0 : 0);
// resumo legível: o primeiro achado (erro antes de alerta) ou o detalhamento do motor
const resumoAp = (a) => {
  const ach = [...(a.achados || SEM)].sort((x, y) => (x.nivel === 'ERRO' ? 0 : 1) - (y.nivel === 'ERRO' ? 0 : 1));
  if (ach.length) return `${ach[0].codigo}: ${ach[0].detalhe}`;
  return (a.detalhamento || SEM)[0] || '';
};

const FILTROS_VAZIOS = { de: '', ate: '', valorMin: '', valorMax: '', desvioMin: '', segmento: 'todos' };
const SEGMENTOS = [['todos', 'todos'], ['demais', 'demais (Grupo B convencional)'], ['gd', 'GD'], ['grupo_a', 'Grupo A'],
  ['branca', 'Tarifa branca'], ['mercado_livre', 'Mercado livre']];
const campoCls = 'px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent';

function Th({ col, ordem, onOrdenar, children, className = '' }) {
  const on = ordem.col === col;
  return (
    <th className={`p-2 cursor-pointer select-none whitespace-nowrap ${className}`} title="clique para ordenar" onClick={() => onOrdenar(col)}
      style={on ? { color: 'var(--accent)' } : undefined}>{children}{on ? (ordem.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>
  );
}

// regras, contas e nota de uma fatura
function DetalheAp({ a }) {
  return (
    <>
      {(a.achados || SEM).map((x, k) => (
        <div key={k} className="mb-1"><b style={{ color: x.nivel === 'ERRO' ? 'var(--danger)' : '#d97706' }}>{x.codigo} {x.nivel === 'ERRO' ? 'erro' : 'alerta'}</b>
          {' — '}{x.detalhe}{x.valor ? ` · ${brl(x.valor)}` : ''}</div>
      ))}
      {(a.detalhamento || SEM).map((d, k) => <div key={`d${k}`} className="mb-1">{d}</div>)}
      {(a.fichas || SEM).includes('F02') && a.estimativa_f02 > 0 && (
        <div className="mb-1">F02: consumo {num(a.consumo_kwh)} kWh × média {num(a.media_kwh)} kWh → excesso {num(a.excesso_kwh)} kWh
          {a.preco_kwh ? ` × ${brl(a.preco_kwh)}/kWh` : ''} = <b>{brl(a.estimativa_f02)}</b>{a.estimativa_auditada ? ' (conferido pelo analista)' : ''}</div>
      )}
      {a.observacao && <div className="mt-1 opacity-70">Nota do analista: {a.observacao}</div>}
    </>
  );
}

export default function EnergiaPanel({ base = 'energia' }) {
  const B = BASES[base] || BASES.energia;
  const ehAcer = base === 'acer';
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [calculando, setCalculando] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [ficha, setFicha] = useState('todas');
  const [nivel, setNivel] = useState('todos'); // todos | erro | alerta
  const [empresa, setEmpresa] = useState('todas');
  const [dist, setDist] = useState('todas');
  const [soReabertas, setSoReabertas] = useState(false);
  const [verCarteira, setVerCarteira] = useState(false); // mostrar também o que já virou processo/requisição
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState(null);
  const [modalFatura, setModalFatura] = useState(null);
  const [regrasAberto, setRegrasAberto] = useState(false);
  const [removidas, setRemovidas] = useState({}); // rejeitadas nesta sessão (o servidor já tirou do resultado)
  const [agrupar, setAgrupar] = useState(true);
  const [ordem, setOrdem] = useState({ col: 'valor', dir: 'desc' });
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [encaminhar, setEncaminhar] = useState(null);
  const navigate = useNavigate();
  const mudarFiltro = (k) => (e) => setFiltros((f) => ({ ...f, [k]: e.target.value }));
  const ordenar = (col) => setOrdem((o) => (o.col === col ? { col, dir: o.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'desc' }));
  const carteira = useCarteira(); // UC + mês já em processo/requisição → sai do total de oportunidades

  // tempo até a tela ter dados, contando a espera do "calculando" (lib/tempoTela.js)
  const medicao = useRef(null);
  const carregar = useCallback((refresh) => {
    setErro('');
    if (!medicao.current) medicao.current = medirTela('auditoria', base);
    const terminar = (ok) => { if (medicao.current) { medicao.current(ok); medicao.current = null; } };
    apiClient.get(B.url, { params: refresh ? { refresh: 1 } : {}, timeout: 600000 })
      .then(({ status, data }) => {
        if (status === 202 || data?.calculando) {
          setCalculando(true);
          setTimeout(() => setTentativa((t) => t + 1), 15000);
          return;
        }
        setCalculando(false);
        setDados(data);
        terminar(true);
      })
      .catch((e) => { setCalculando(false); setErro(e?.response?.data?.error || e.message); terminar(false); });
  }, [B.url, base]);
  useEffect(() => { carregar(false); }, [carregar, tentativa]);
  const recalcular = () => { setDados(null); setRemovidas({}); carregar(true); };

  // tudo o que as regras SELECIONADAS acharam (o backend já aplica só as marcadas no botão Regras)
  const todos = useMemo(() => (dados?.apontamentos || SEM).filter((a) => !removidas[a.id]
    && ((a.fichas || SEM).length > 0 || (a.alertas || SEM).length > 0)), [dados, removidas]);
  // UC + mês que já virou processo/requisição sai da lista: antes só saía até renovar a página
  const aps = useMemo(() => (verCarteira ? todos
    : todos.filter((a) => !carteira.procurar(a.uc, a.mes_referencia).noMes)), [todos, carteira, verCarteira]);
  const empresas = useMemo(() => [...new Set(aps.map((a) => a.empresa || String(a.cod_empresa)))].sort(), [aps]);
  const dists = useMemo(() => [...new Set(aps.map((a) => a.distribuidora))].sort(), [aps]);
  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return aps.filter((a) => {
      const fs = a.fichas || SEM;
      const al = a.alertas || SEM;
      if (nivel === 'erro' && !fs.length) return false;
      if (nivel === 'alerta' && !al.length) return false;
      if (ficha !== 'todas' && !fs.includes(ficha) && !al.includes(ficha)) return false;
      return (empresa === 'todas' || (a.empresa || String(a.cod_empresa)) === empresa)
        && (dist === 'todas' || a.distribuidora === dist)
        && (!soReabertas || a.rejeitada)
        && passaFiltros(a, filtros, valorAp(a))
        && casaBusca(q, a.uc, a.distribuidora, a.empresa, a.cod_empresa, a.id,
          ...carteira.procurar(a.uc, a.mes_referencia).processos.map((p) => p.codigo));
    });
  }, [aps, ficha, nivel, empresa, dist, soReabertas, busca, carteira, filtros]);
  const grupos = useMemo(() => ordenarGrupos(agruparPorUC(linhas, valorAp, agrupar), ordem), [linhas, agrupar, ordem]);
  const contagem = useMemo(() => {
    const pf = {}; const pa = {};
    let nErro = 0; let nAlerta = 0; let valor = 0; let reab = 0;
    aps.forEach((a) => {
      const fs = a.fichas || SEM;
      fs.forEach((f) => { pf[f] = (pf[f] || 0) + 1; });
      (a.alertas || SEM).forEach((f) => { pa[f] = (pa[f] || 0) + 1; });
      if (fs.length) nErro += 1; else nAlerta += 1;
      valor += valorAp(a);
      if (a.rejeitada && fs.length) reab += 1;
    });
    const cart = dividirCarteira(todos, carteira, (a) => a.uc, (a) => a.mes_referencia, valorAp);
    return { pf, pa, nErro, nAlerta, valor: cart.valorOp, cart, reab };
  }, [aps, todos, carteira]);
  // 30 por página; busca/filtros já rodaram sobre TODOS os apontamentos (linhas). Filtro novo → página 1.
  const [pagina, setPagina] = useState(1);
  useEffect(() => { setPagina(1); }, [ficha, nivel, empresa, dist, soReabertas, busca, filtros, agrupar, ordem]);
  const pag = paginar(grupos, pagina);
  const somaLinhas = useMemo(() => dividirCarteira(linhas, carteira, (a) => a.uc, (a) => a.mes_referencia, valorAp).valorOp, [linhas, carteira]);

  // linha do modal: os campos que ele lê do apontamento
  const linhaModal = useCallback((a) => ({
    id: a.id, UC: a.uc, uc: a.uc, numero_instalacao: a.uc, cod_empresa: a.cod_empresa, mes_referencia: a.mes_referencia,
    fichas_aplicadas: [...(a.fichas || SEM), ...(a.alertas || SEM)].join(','), fonte: ehAcer ? 'acer' : undefined,
    link_fatura: a.link_fatura, dossie_base: base, ressarcimento_estimado: valorAp(a), desvio_pct: a.desvio_pct,
    classificacao_historico: a.classificacao_historico, observacao_auditado: a.observacao || '',
    em_carteira: carteira.procurar(a.uc, a.mes_referencia).noMes,
  }), [base, ehAcer, carteira]);
  // todos os meses apontados da UC aberta (sem os filtros da tela)
  const mesesDoModal = useMemo(() => {
    if (!modalFatura) return SEM;
    const k = chaveUC(modalFatura);
    return todos.filter((a) => chaveUC(a) === k).map(linhaModal);
  }, [todos, modalFatura, linhaModal]);

  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(linhas.map((a) => ({
      'Regras (erro)': (a.fichas || SEM).join(','), 'Regras (alerta)': (a.alertas || SEM).join(','), Empresa: a.empresa,
      'Cód. empresa': a.cod_empresa, Distribuidora: a.distribuidora, UC: a.uc, 'Mês ref.': mesBR(a.mes_referencia),
      Processo: carteira.procurar(a.uc, a.mes_referencia).processos.map((p) => p.codigo).join(', '),
      'Em carteira (UC+mês)': carteira.procurar(a.uc, a.mes_referencia).noMes ? 'sim' : '',
      'Valor envolvido (erros)': valorAp(a) || null, 'Desvio %': a.desvio_pct || null,
      Segmentos: (a.segmentos || SEM).join(', '), 'Nota do analista': a.observacao || '',
      'Rejeitada antes': a.rejeitada ? `${(a.rejeitada.regras || SEM).join(',')} (${a.rejeitada.usuario}, ${a.rejeitada.em})` : '',
      'O que foi encontrado': [...(a.achados || SEM).map((x) => `${x.codigo} ${x.nivel}: ${x.detalhe}`), ...(a.detalhamento || SEM)].join(' | '),
      Fatura: pdfLink(a.link_fatura), id: a.id,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${B.aba} - regras`);
    XLSX.writeFile(wb, `auditoria_${base}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (!dados) {
    return (
      <div className="p-6 text-sm">
        {erro ? <span className="text-[var(--danger)]">Erro: {erro}</span>
          : <span className="opacity-70">{calculando ? B.carregando : 'Carregando…'}</span>}
      </div>
    );
  }
  const sel = dados.regras_selecionadas || SEM;
  const comAlgo = sel.filter((f) => contagem.pf[f] || contagem.pa[f]);

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap gap-3">
        <Card titulo="Faturas analisadas" valor={num(dados.faturas_analisadas)} sub={`${num(dados.ucs_analisadas)} UCs · calculado ${dados.gerado_em}`} />
        <Card titulo="Regras aplicadas" valor={num(sel.length)} sub="as marcadas no botão Regras" />
        <Card titulo="Faturas com erro" valor={num(contagem.nErro)} sub="a regra se confirmou com os números da fatura" cor="#dc2626" />
        <Card titulo="Faturas só com alerta" valor={num(contagem.nAlerta)} sub="indício — conferir na fatura" cor="#d97706" />
        <Card titulo="Valor envolvido (erros)" valor={brl(contagem.valor)} sub="oportunidades: sem processo/requisição na UC + mês" />
        {contagem.cart.nCart > 0 && <Card titulo="Já em carteira" valor={brl(contagem.cart.valorCart)}
          sub={`${num(contagem.cart.nCart)} faturas com processo/requisição — fora da lista e do total`} cor="var(--accent)" />}
        {contagem.reab > 0 && <Card titulo="Reabertas" valor={num(contagem.reab)} sub="rejeitadas antes, com regra nova apontando" cor="#2b8fd6" />}
      </div>

      <div className="text-[11px] opacity-60">
        Aparecem só as regras marcadas no botão ⚙ Regras. Rejeição por regra: a fatura rejeitada não volta pelas regras já rejeitadas;
        se outra regra apontar, ela reaparece marcada <b>↩ rejeitada antes</b> — decida só sobre o problema novo.
        {!dados.aneel_importado && ' · Tarifas da ANEEL ainda não importadas (⚙ Regras → Atualizar agora).'}
      </div>
      {erro && <div className="text-xs text-[var(--danger)]">{erro}</div>}

      <div className="flex flex-wrap gap-2 text-[11px]">
        {comAlgo.length === 0 && <span className="opacity-60">Nenhuma das regras selecionadas apontou nada.</span>}
        {comAlgo.map((f) => (
          <button key={f} type="button" onClick={() => setFicha(ficha === f ? 'todas' : f)}
            className={`px-2 py-0.5 rounded-full border ${ficha === f ? 'border-[var(--accent)] font-semibold' : 'border-[var(--cpv2-border)]'}`}>
            {f}{FICHA_ROT[f] ? ` · ${FICHA_ROT[f]}` : ''}
            {contagem.pf[f] ? <span style={{ color: '#dc2626' }}> · {contagem.pf[f]} erro</span> : null}
            {contagem.pa[f] ? <span style={{ color: '#d97706' }}> · {contagem.pa[f]} alerta</span> : null}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-3 items-center text-xs">
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Regra:</span>
          <select value={ficha} onChange={(e) => setFicha(e.target.value)} className="px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent">
            <option value="todas">todas</option>
            {sel.map((f) => <option key={f} value={f}>{f}{FICHA_ROT[f] ? ` — ${FICHA_ROT[f]}` : ''} ({contagem.pf[f] || 0} erro{contagem.pa[f] ? ` + ${contagem.pa[f]} alerta` : ''})</option>)}
          </select></label>
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Nível:</span>
          <select value={nivel} onChange={(e) => setNivel(e.target.value)} className="px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent">
            <option value="todos">erro e alerta</option>
            <option value="erro">só erro</option>
            <option value="alerta">só alerta</option>
          </select></label>
        {!ehAcer && <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Empresa:</span>
          <select value={empresa} onChange={(e) => setEmpresa(e.target.value)} className="px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent max-w-[220px]">
            <option value="todas">todas</option>
            {empresas.map((d) => <option key={d} value={d}>{d}</option>)}
          </select></label>}
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Distribuidora:</span>
          <select value={dist} onChange={(e) => setDist(e.target.value)} className="px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent max-w-[220px]">
            <option value="todas">todas</option>
            {dists.map((d) => <option key={d} value={d}>{d}</option>)}
          </select></label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={soReabertas} onChange={(e) => setSoReabertas(e.target.checked)} /> só reabertas</label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer" title="Apontamentos cuja unidade + mês já tem processo ou requisição">
          <input type="checkbox" checked={verCarteira} onChange={(e) => setVerCarteira(e.target.checked)} /> mostrar já em processo/requisição{contagem.cart.nCart > 0 ? ` (${num(contagem.cart.nCart)})` : ''}</label>
        <BarraBusca valor={busca} onChange={setBusca} />
        <span className="opacity-70">{agrupar ? `${num(grupos.length)} UCs · ` : ''}{num(linhas.length)} faturas · {brl(somaLinhas)}</span>
        <button onClick={() => setRegrasAberto(true)} className="ml-auto px-3 py-1 rounded-md font-semibold text-white"
          style={{ background: B.cor }} title={`Escolher as regras do catálogo aplicadas às ${B.titulo}`}>
          ⚙ Regras ({sel.length})</button>
        <button onClick={exportar} className="px-3 py-1 rounded-md font-semibold border border-[var(--cpv2-border)]">⬇ Excel</button>
        <button onClick={recalcular} className="px-3 py-1 rounded-md font-semibold border border-[var(--cpv2-border)]">↻ Rodar de novo</button>
      </div>

      <div className="flex flex-wrap gap-3 items-center text-xs">
        <label className="inline-flex items-center gap-1.5 cursor-pointer" title="Uma linha por unidade, com os meses apontados dentro">
          <input type="checkbox" checked={agrupar} onChange={(e) => { setAgrupar(e.target.checked); setAberta(null); }} /> agrupar por UC</label>
        <span className="inline-flex items-center gap-1.5"><span className="opacity-70">Período:</span>
          <input type="month" value={filtros.de} onChange={mudarFiltro('de')} className={campoCls} aria-label="mês inicial" /> a
          <input type="month" value={filtros.ate} onChange={mudarFiltro('ate')} className={campoCls} aria-label="mês final" /></span>
        <span className="inline-flex items-center gap-1.5"><span className="opacity-70">Valor (R$):</span>
          <input type="number" min="0" value={filtros.valorMin} onChange={mudarFiltro('valorMin')} placeholder="mín." className={`${campoCls} w-24`} aria-label="valor mínimo" />
          <input type="number" min="0" value={filtros.valorMax} onChange={mudarFiltro('valorMax')} placeholder="máx." className={`${campoCls} w-24`} aria-label="valor máximo" /></span>
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Desvio mín. %:</span>
          <input type="number" value={filtros.desvioMin} onChange={mudarFiltro('desvioMin')} className={`${campoCls} w-20`} /></label>
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Segmento:</span>
          <select value={filtros.segmento} onChange={mudarFiltro('segmento')} className={campoCls}>
            {SEGMENTOS.map(([v, rot]) => <option key={v} value={v}>{rot}</option>)}
          </select></label>
        <button type="button" onClick={() => setFiltros(FILTROS_VAZIOS)} className="text-[var(--accent)]">limpar</button>
        {!ehAcer && (
          <span className="ml-auto inline-flex items-center gap-3 text-[11px] opacity-80">
            <span><span className="aud-legenda-swatch aud-sw-ouro">★</span> nota: apontamento verdadeiro</span>
            <span><span className="aud-legenda-swatch aud-sw-azul">▲</span> nota: dentro da resolução ou sem média</span>
          </span>
        )}
      </div>

      <div className="overflow-auto border border-[var(--cpv2-border)] rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-[var(--cpv2-surface)]">
            <tr className="text-left">
              <th className="p-2 w-6" /><th className="p-2">Erro</th><th className="p-2">Alerta</th>
              <Th col="empresa" ordem={ordem} onOrdenar={ordenar}>Empresa</Th>
              <Th col="distribuidora" ordem={ordem} onOrdenar={ordenar}>Distribuidora</Th>
              <Th col="uc" ordem={ordem} onOrdenar={ordenar}>UC</Th>
              <Th col="mes" ordem={ordem} onOrdenar={ordenar}>Mês</Th><th className="p-2">Processo</th>
              <th className="p-2">O que foi encontrado</th>
              <Th col="desvio" ordem={ordem} onOrdenar={ordenar} className="text-right">Desvio</Th>
              <Th col="valor" ordem={ordem} onOrdenar={ordenar} className="text-right">Valor envolvido</Th><th className="p-2">Fatura</th>
            </tr>
          </thead>
          <tbody>
            {pag.itens.map((g) => {
              const a = g.rep;
              const varios = g.n > 1;
              const cor = corDaNota(a.observacao);
              return (
                <React.Fragment key={g.chave}>
                  <tr onClick={() => setModalFatura(linhaModal(a))}
                    className={`border-t border-[var(--cpv2-border)] cursor-pointer hover:bg-[var(--cpv2-surface)] align-top ${cor ? `aud-linha-${cor}` : ''}`}>
                    <td className="p-2" onClick={(e) => { e.stopPropagation(); setAberta(aberta === g.chave ? null : g.chave); }}
                      title={varios ? 'ver os meses' : 'ver o detalhe das regras'}>{aberta === g.chave ? '▾' : '▸'}</td>
                    <td className="p-2 font-semibold" style={{ color: '#dc2626' }}>{g.fichas.join(', ') || '—'}
                      {g.itens.some((x) => x.parcelamento) && <div className="text-[10px]" title="Tem parcelamento (Art. 113)">Art. 113</div>}
                      {a.rejeitada && <div className="text-[10px] font-normal" style={{ color: '#2b8fd6' }}>
                        ↩ rejeitada antes por {(a.rejeitada.regras || SEM).join(', ')} ({a.rejeitada.usuario || '—'}, {a.rejeitada.em})</div>}
                    </td>
                    <td className="p-2" style={{ color: '#d97706' }}>{g.alertas.join(', ') || '—'}</td>
                    <td className="p-2">{a.empresa || a.cod_empresa}</td>
                    <td className="p-2">{a.distribuidora}</td>
                    <td className="p-2">{a.uc}</td>
                    <td className="p-2 whitespace-nowrap">{varios
                      ? <><b>{g.n} faturas</b><div className="text-[10px] opacity-70">{mesBR(g.mesIni)} a {mesBR(g.mesFim)}</div></>
                      : mesBR(a.mes_referencia)}</td>
                    <td className="p-2"><CelulaProcesso carteira={carteira} uc={a.uc} mes={a.mes_referencia} /></td>
                    <td className="p-2 max-w-[520px]">{varios ? `${mesBR(a.mes_referencia)} (maior valor): ` : ''}{resumoAp(a)}</td>
                    <td className="p-2 text-right">{g.desvio ? `${num(g.desvio)}%` : '—'}</td>
                    <td className="p-2 text-right font-semibold">{g.valor ? brl(g.valor) : '—'}</td>
                    <td className="p-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {a.link_fatura ? <a href={pdfLink(a.link_fatura)} target="_blank" rel="noreferrer" className="text-[var(--accent)]">PDF</a> : '—'}
                      <button type="button" className="ml-2 text-[var(--accent)]" title="Dossiê do apontamento (PDF): explica cada regra, a tese, como foi aplicada, a conta e a fatura com os valores marcados"
                        onClick={async () => { const m = await abrirDossie(base, a.id); if (m) setErro(m); }}>📑 Dossiê</button>
                      {!ehAcer && <button type="button" className="ml-2 text-[var(--accent)]" title="Baixar todas as faturas da unidade (.zip) ou passar no OCR Inteligente"
                        onClick={() => setEncaminhar(linhaModal(a))}>↗ Encaminhar</button>}</td>
                  </tr>
                  {aberta === g.chave && g.itens.map((x) => (
                    <tr key={x.id} className="bg-[color-mix(in_srgb,var(--fg)_4%,transparent)] align-top"><td />
                      <td colSpan={9} className="p-2">
                        {varios && <div className="mb-1 font-semibold">
                          <button type="button" className="text-[var(--accent)]" onClick={() => setModalFatura(linhaModal(x))}>{mesBR(x.mes_referencia)} · abrir fatura</button>
                          {' · '}{[...(x.fichas || SEM), ...(x.alertas || SEM)].join(', ')}
                          {carteira.procurar(x.uc, x.mes_referencia).noMes ? ' · já em processo/requisição' : ''}</div>}
                        <DetalheAp a={x} />
                      </td>
                      <td className="p-2 text-right font-semibold">{varios && valorAp(x) ? brl(valorAp(x)) : ''}</td><td />
                    </tr>
                  ))}
                </React.Fragment>
              );
            })}
            {!linhas.length && <tr><td colSpan={12} className="p-4 text-center opacity-60">nenhum apontamento com esses filtros</td></tr>}
          </tbody>
        </table>
      </div>
      <Paginacao pag={pag} onPagina={setPagina} rotulo={agrupar ? 'UCs' : 'faturas'} />

      {modalFatura && (
        <ModalFaturaMontada key={modalFatura.id} row={modalFatura} onClose={() => setModalFatura(null)}
          apontamentosUC={mesesDoModal} onSwitchFatura={setModalFatura} onEncaminhar={ehAcer ? undefined : setEncaminhar}
          onRequisicao={(ids) => setRemovidas((m) => ({ ...m, ...Object.fromEntries(ids.map((i) => [i, true])) }))}
          onRejeitado={(id) => setRemovidas((m) => ({ ...m, [String(id ?? modalFatura.id)]: true }))} />
      )}
      {encaminhar && <EncaminharPopup row={encaminhar} onClose={() => setEncaminhar(null)} navigate={navigate} />}
      {regrasAberto && (
        <RegrasModal conjunto={base} titulo={`Regras aplicadas às ${B.titulo}`} onClose={() => setRegrasAberto(false)}
          onSalvo={() => { setRegrasAberto(false); recalcular(); }} />
      )}
    </div>
  );
}
