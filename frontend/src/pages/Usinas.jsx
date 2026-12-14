import React, { useCallback, useEffect, useMemo, useState } from 'react';
import apiClient from '../services/apiClient';
import { abrirDossie } from '../components/dossieApontamento';

// ⚡ Tela de Usinas (usina-first). Fluxo: LISTA de usinas (com contagem de irregularidades) →
// DOSSIÊ da usina (linha do tempo de eventos + faturas mês a mês) → FATURA (abre como o layout,
// com os campos do erro destacados — Fase 3, em construção). Somente leitura.
// Os eventos de documentação (ligação/conexão, vistoria, parecer) virão da aba "Anexos" do portal
// quando forem ingeridos; hoje a linha do tempo deriva das faturas.

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v, d = 0) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: d });
const mesBR = (m) => (m && m.length >= 7 ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : m || '—');
const VAZIO = [];

const cardCls = 'rounded-lg p-3 border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)]';

// ---------- LISTA (Fase 1) ----------
function ListaUsinas({ onAbrir }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [so, setSo] = useState('todas'); // todas | com_erro | limpas

  useEffect(() => {
    let vivo = true;
    apiClient.get('/api/v1/usinas/lista')
      .then(({ data }) => { if (vivo) setDados(data.usinas || VAZIO); })
      .catch((e) => { if (vivo) setErro(e?.response?.data?.error || e.message); });
    return () => { vivo = false; };
  }, []);

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (dados || VAZIO).filter((u) => {
      if (so === 'com_erro' && !u.n_erro) return false;
      if (so === 'limpas' && (u.n_erro || u.n_alerta)) return false;
      if (!q) return true;
      return [u.usina, u.titular, u.distribuidora, u.uc].some((x) => (x || '').toLowerCase().includes(q));
    });
  }, [dados, busca, so]);

  const tot = useMemo(() => (dados || VAZIO).reduce((a, u) => ({
    usinas: a.usinas + 1, comErro: a.comErro + (u.n_erro ? 1 : 0),
    erros: a.erros + u.n_erro, valor: a.valor + (u.valor_erros || 0),
  }), { usinas: 0, comErro: 0, erros: 0, valor: 0 }), [dados]);

  if (erro) return <div className="p-6 text-sm text-[var(--danger)]">Erro: {erro}</div>;
  if (!dados) return <div className="p-6 text-sm opacity-70">Carregando usinas…</div>;

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Usinas</h1>
          <div className="text-xs opacity-60">{tot.usinas} usinas · {tot.comErro} com possível irregularidade · {brl(tot.valor)} em erros</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center text-xs">
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="buscar usina, titular, concessionária ou UC"
          className="px-3 py-1.5 rounded border border-[var(--cpv2-border)] bg-transparent min-w-[280px]" />
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Mostrar:</span>
          <select value={so} onChange={(e) => setSo(e.target.value)} className="px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent">
            <option value="todas">todas</option>
            <option value="com_erro">só com erro</option>
            <option value="limpas">sem apontamento</option>
          </select></label>
        <span className="opacity-60">{linhas.length} usina(s)</span>
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
        {linhas.map((u) => (
          <button key={u.chave} type="button" onClick={() => onAbrir(u)}
            className={`${cardCls} text-left hover:border-[var(--accent)] transition-colors`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold truncate" title={u.usina || u.titular}>{u.usina || u.titular || `UC ${u.uc}`}</div>
                <div className="text-[11px] opacity-60 truncate">{u.distribuidora} · UC {u.uc}</div>
              </div>
              {u.n_erro > 0
                ? <span className="shrink-0 px-2 py-0.5 rounded-full text-white text-xs font-bold" style={{ background: '#dc2626' }}>{u.n_erro}</span>
                : <span className="shrink-0 px-2 py-0.5 rounded-full text-xs" style={{ background: 'var(--cpv2-surface)', border: '1px solid var(--cpv2-border)', color: '#1f9d6b' }}>ok</span>}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
              <span className="opacity-70">{u.n_faturas} faturas</span>
              <span className="opacity-70">{mesBR(u.primeira_fatura)} → {mesBR(u.ultima_fatura)}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-[11px]">
              {u.n_erro > 0 && <span style={{ color: '#dc2626' }}>● {u.n_erro} erro</span>}
              {u.n_alerta > 0 && <span style={{ color: '#d97706' }}>● {u.n_alerta} alerta</span>}
              {u.n_oportunidade > 0 && <span style={{ color: '#16a34a' }}>● {u.n_oportunidade} oportunidade</span>}
              {u.valor_erros > 0 && <span className="ml-auto font-semibold">{brl(u.valor_erros)}</span>}
            </div>
          </button>
        ))}
        {!linhas.length && <div className="opacity-60 text-sm p-4">nenhuma usina com esse filtro</div>}
      </div>
    </div>
  );
}

// ---------- LINHA DO TEMPO DE EVENTOS (Fase 2) ----------
const ICONE_EVENTO = {
  primeira_fatura: '🧾', ultima_fatura: '🧾', fatura: '🧾',
  construcao: '🏗️', obra_rede: '🔌', usina_full: '⚡', cod: '📈',
  ligacao: '🔌', vistoria: '🔎', documento: '📎',
};
function Timeline({ eventos }) {
  if (!eventos?.length) return null;
  return (
    <ol className="relative border-l border-[var(--cpv2-border)] ml-2 mt-2 space-y-3">
      {eventos.map((ev, i) => (
        <li key={i} className="ml-4">
          <span className="absolute -left-[9px] flex items-center justify-center w-4 h-4 rounded-full bg-[var(--cpv2-surface)] border border-[var(--cpv2-border)] text-[10px]">
            {ICONE_EVENTO[ev.tipo] || '•'}
          </span>
          <div className="text-xs">
            <span className="font-semibold">{mesBR(ev.data)}</span>
            {ev.fonte === 'cadastro' && <span className="ml-1 text-[10px] opacity-50">(cadastro)</span>}
            {ev.fonte === 'anexo' && <span className="ml-1 text-[10px] opacity-50">(anexo)</span>}
            <span className="ml-2">{ev.titulo}</span>
            {ev.detalhe && <span className="opacity-60"> — {ev.detalhe}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------- DOSSIÊ DA USINA (Fase 2) ----------
function DossieUsina({ usinaLista, onVoltar, onAbrirFatura }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    apiClient.get('/api/v1/usinas/detalhe', { params: { chave: usinaLista.chave } })
      .then(({ data }) => { if (vivo) setD(data); })
      .catch((e) => { if (vivo) setErro(e?.response?.data?.error || e.message); });
    return () => { vivo = false; };
  }, [usinaLista.chave]);

  const cab = d || usinaLista;
  return (
    <div className="w-full space-y-4">
      <button onClick={onVoltar} className="text-xs text-[var(--accent)]">← voltar para a lista</button>
      <div className={cardCls}>
        <div className="text-lg font-bold">{cab.usina || cab.titular || `UC ${cab.uc}`}</div>
        <div className="text-xs opacity-70">{cab.distribuidora} · UC {cab.uc}{cab.titular ? ` · ${cab.titular}` : ''}</div>
      </div>

      {erro && <div className="text-sm text-[var(--danger)]">Erro: {erro}</div>}
      {!d && !erro && <div className="text-sm opacity-70">carregando dossiê…</div>}

      {d && (d.situacao || d.conectada || d.ligacao_ancora) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs opacity-80">
          {d.situacao && <span>Situação: <b>{d.situacao}</b></span>}
          {d.conectada && <span>Conectada: <b>{d.conectada}</b></span>}
          {d.ligacao_ancora && <span>Ligação (âncora): <b>{mesBR(d.ligacao_ancora)}</b></span>}
        </div>
      )}

      {d && d.primeira_fatura_atrasada && (
        <div className="rounded-lg p-3 border" style={{ borderColor: '#dc2626', background: 'rgba(220,38,38,0.06)' }}>
          <div className="text-sm font-semibold" style={{ color: '#dc2626' }}>⚠ 1ª fatura atrasada</div>
          <div className="text-xs mt-0.5">
            A 1ª fatura capturada é <b>{d.gap_primeira_fatura_meses} {d.gap_primeira_fatura_meses === 1 ? 'mês' : 'meses'}</b> após
            a ligação da usina (âncora {mesBR(d.ligacao_ancora)}). Período entre a ligação e a 1ª fatura pode ser objeto de ressarcimento.
          </div>
        </div>
      )}

      {d && (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(260px, 340px) 1fr' }}>
          {/* linha do tempo de eventos */}
          <div className={cardCls}>
            <div className="text-sm font-semibold mb-1">Linha do tempo</div>
            <div className="text-[11px] opacity-60 mb-2">eventos da usina — ligação, vistoria e documentos entram quando os <b>Anexos</b> do portal forem trazidos</div>
            <Timeline eventos={d.eventos} />
          </div>

          {/* faturas mês a mês (clicáveis) */}
          <div className={cardCls}>
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">Faturas ({d.faturas.length})</div>
              <div className="text-[11px] opacity-60">clique num mês para abrir a fatura</div>
            </div>
            <div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
              {d.faturas.map((f) => {
                const temErro = (f.fichas || VAZIO).length > 0;
                const temAlerta = !temErro && (f.alertas || VAZIO).length > 0;
                const cor = temErro ? '#dc2626' : temAlerta ? '#d97706' : 'var(--cpv2-border)';
                return (
                  <button key={f.id_fatura} type="button" onClick={() => onAbrirFatura(f, d)}
                    className="rounded-md px-2 py-1.5 text-left border hover:border-[var(--accent)]"
                    style={{ borderColor: cor }} title={(f.fichas || VAZIO).concat(f.alertas || VAZIO).join(', ')}>
                    <div className="text-xs font-semibold">{mesBR(f.mes_referencia)}</div>
                    <div className="text-[11px] opacity-70">{brl(f.total_a_pagar)}</div>
                    {temErro && <div className="text-[10px]" style={{ color: '#dc2626' }}>{f.fichas.join(', ')}</div>}
                    {temAlerta && <div className="text-[10px]" style={{ color: '#d97706' }}>{f.alertas.join(', ')}</div>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {d && d.documentos && d.documentos.length > 0 && (
        <div className={cardCls}>
          <div className="text-sm font-semibold mb-2">Documentos da usina ({d.documentos.length})</div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
            {d.documentos.map((doc, i) => (
              <div key={i} className="rounded-md border border-[var(--cpv2-border)] px-2 py-1.5">
                <div className="text-xs font-medium truncate" title={doc.nome}>{doc.nome}</div>
                <div className="text-[11px] opacity-60 flex justify-between gap-2">
                  <span className="truncate">{doc.tipo || '—'}</span>
                  {doc.data_upload && <span className="shrink-0">{mesBR(doc.data_upload)}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- FATURA (Fase 3 — placeholder: resumo + dossiê PDF; layout destacado em construção) ----------
function ModalFaturaUsina({ fatura, usina, onClose }) {
  const [msg, setMsg] = useState('');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="w-[min(700px,95vw)] max-h-[90vh] overflow-auto rounded-xl p-5 bg-[var(--cpv2-surface)] border border-[var(--cpv2-border)]"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-lg font-bold">{usina.usina || usina.titular} — {mesBR(fatura.mes_referencia)}</div>
            <div className="text-xs opacity-70">{usina.distribuidora} · UC {usina.uc} · total {brl(fatura.total_a_pagar)}</div>
          </div>
          <button onClick={onClose} className="text-sm opacity-70 hover:opacity-100">✕ fechar</button>
        </div>
        <div className="mt-3 text-sm">
          {(fatura.fichas || VAZIO).length > 0 && <div><b style={{ color: '#dc2626' }}>Erros:</b> {fatura.fichas.join(', ')}</div>}
          {(fatura.alertas || VAZIO).length > 0 && <div><b style={{ color: '#d97706' }}>Alertas:</b> {fatura.alertas.join(', ')}</div>}
          {(fatura.oportunidades || VAZIO).length > 0 && <div><b style={{ color: '#16a34a' }}>Oportunidades:</b> {fatura.oportunidades.join(', ')}</div>}
          {!(fatura.fichas || VAZIO).length && !(fatura.alertas || VAZIO).length && !(fatura.oportunidades || VAZIO).length &&
            <div className="opacity-70">Nenhum apontamento nesta fatura.</div>}
        </div>
        <div className="mt-4 rounded-md border border-dashed border-[var(--cpv2-border)] p-3 text-xs opacity-70">
          🚧 A visão “fatura como o layout original, com os campos do erro destacados” é a próxima etapa (Fase 3).
          Por enquanto, abra o dossiê (PDF) que marca os valores na fatura.
        </div>
        <div className="mt-3 flex gap-2">
          <button onClick={async () => { const m = await abrirDossie('usinas', fatura.id_fatura); if (m) setMsg(m); }}
            className="px-3 py-1.5 rounded-md text-white text-sm font-semibold" style={{ background: 'var(--accent)' }}>📑 Abrir dossiê (PDF)</button>
        </div>
        {msg && <div className="mt-2 text-xs text-[var(--danger)]">{msg}</div>}
      </div>
    </div>
  );
}

// ---------- PÁGINA ----------
export default function Usinas() {
  const [sel, setSel] = useState(null);       // usina da lista selecionada
  const [fatura, setFatura] = useState(null); // { fatura, usina } para o modal
  const voltar = useCallback(() => setSel(null), []);

  return (
    <div className="p-4 md:p-6 w-full">
      {!sel
        ? <ListaUsinas onAbrir={setSel} />
        : <DossieUsina usinaLista={sel} onVoltar={voltar}
            onAbrirFatura={(f, d) => setFatura({ fatura: f, usina: { ...sel, ...d } })} />}
      {fatura && <ModalFaturaUsina fatura={fatura.fatura} usina={fatura.usina} onClose={() => setFatura(null)} />}
    </div>
  );
}
