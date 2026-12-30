import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import apiClient from '../services/apiClient';
import { abrirDossie } from '../components/dossieApontamento';
import BalancoUsina from '../components/BalancoUsina';
import PrazosConexao from '../components/PrazosConexao';
import { ROTULO_CREDITO } from '../lib/creditosUsina';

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

// Colunas da planilha de usinas. `num` = alinha à direita; `sort(u)` = valor de ordenação;
// `cell(u)` = conteúdo da célula; `total(T)` = valor na linha de TOTAIS (opcional).
// rótulo curto do apontamento de ciclo (saldo na 1ª fatura / faturou antes de ligar)
const CICLO_LABEL = { saldo_sem_geracao: 'Saldo na 1ª fatura', fatura_antes_ligacao: 'Fatura antes da ligação' };
function BadgeCiclo({ alerta, texto }) {
  if (!alerta) return null;
  return (
    <span title={texto || ''}
      className="ml-1.5 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium align-middle"
      style={{ color: '#b45309', background: 'rgba(180,83,9,0.12)', border: '1px solid rgba(180,83,9,0.4)' }}>
      ⚠ {CICLO_LABEL[alerta] || 'Ciclo'}
    </span>
  );
}

const COLS_USINA = [
  { key: 'usina', rotulo: 'Usina', sort: (u) => (u.usina || u.titular || u.uc || '').toLowerCase(),
    cell: (u) => (
      <span className="font-semibold">
        {u.usina || u.titular || `UC ${u.uc}`}
        <BadgeCiclo alerta={u.alerta_ciclo} texto={u.texto_ciclo} />
        {(u.avisos_credito || VAZIO).length > 0 && (
          <span className="ml-1.5 text-[10px] font-normal opacity-70" title="Créditos mês a mês: detalhe no dossiê da usina">
            · {u.avisos_credito.map((t) => ROTULO_CREDITO[t] || t).join(' · ')}
          </span>
        )}
        {u.prazo_conexao && (
          <span className="ml-1.5 text-[10px] font-normal opacity-70" title="Prazos de conexão: detalhe no dossiê da usina">
            · prazo de conexão: {u.prazo_conexao}
          </span>
        )}
      </span>
    ) },
  { key: 'titular', rotulo: 'Titular', sort: (u) => (u.titular || '').toLowerCase(), cell: (u) => u.titular || '—' },
  { key: 'distribuidora', rotulo: 'Concessionária', sort: (u) => (u.distribuidora || '').toLowerCase(), cell: (u) => u.distribuidora || '—' },
  { key: 'uc', rotulo: 'UC', sort: (u) => (u.uc || '').toLowerCase(), cell: (u) => u.uc || '—' },
  { key: 'n_faturas', rotulo: 'Faturas', num: true, sort: (u) => u.n_faturas || 0, cell: (u) => u.n_faturas || 0, total: (T) => T.nf },
  { key: 'primeira_fatura', rotulo: 'Período', sort: (u) => u.primeira_fatura || '', cell: (u) => `${mesBR(u.primeira_fatura)} → ${mesBR(u.ultima_fatura)}` },
  { key: 'n_erro', rotulo: 'Erros', num: true, cor: '#dc2626', sort: (u) => u.n_erro || 0,
    cell: (u) => (u.n_erro ? <b style={{ color: '#dc2626' }}>{u.n_erro}</b> : <span className="opacity-30">0</span>), total: (T) => T.e },
  { key: 'n_alerta', rotulo: 'Alertas', num: true, cor: '#d97706', sort: (u) => u.n_alerta || 0,
    cell: (u) => (u.n_alerta ? <span style={{ color: '#d97706' }}>{u.n_alerta}</span> : <span className="opacity-30">0</span>), total: (T) => T.al },
  { key: 'n_oportunidade', rotulo: 'Oport.', num: true, cor: '#16a34a', sort: (u) => u.n_oportunidade || 0,
    cell: (u) => (u.n_oportunidade ? <span style={{ color: '#16a34a' }}>{u.n_oportunidade}</span> : <span className="opacity-30">0</span>), total: (T) => T.op },
  { key: 'valor_erros', rotulo: 'R$ em erro', num: true, sort: (u) => u.valor_erros || 0,
    cell: (u) => (u.valor_erros ? <b>{brl(u.valor_erros)}</b> : <span className="opacity-30">—</span>), total: (T) => brl(T.ve) },
  { key: 'valor_oportunidade', rotulo: 'R$ oport.', num: true, sort: (u) => u.valor_oportunidade || 0,
    cell: (u) => (u.valor_oportunidade ? brl(u.valor_oportunidade) : <span className="opacity-30">—</span>), total: (T) => brl(T.vo) },
];

// ---------- LISTA (Fase 1) ----------
function ListaUsinas({ onAbrir }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [so, setSo] = useState('todas'); // todas | com_erro | limpas | prazo | credito:<tipo>
  const [creditosCalc, setCreditosCalc] = useState(false); // o balanço de todas as usinas ainda está sendo calculado
  const [ord, setOrd] = useState({ col: 'n_erro', dir: 'desc' }); // ordenação da planilha

  useEffect(() => {
    let vivo = true;
    let timer = null;
    let tentativas = 0;
    const buscar = () => apiClient.get('/api/v1/usinas/lista')
      .then(({ data }) => {
        if (!vivo) return;
        setDados(data.usinas || VAZIO);
        // os avisos de crédito chegam depois, sem segurar a lista (até ~3 min de espera)
        tentativas += 1;
        const falta = !!data.creditos_calculando && tentativas < 10;
        setCreditosCalc(falta);
        if (falta) timer = setTimeout(buscar, 20000);
      })
      .catch((e) => { if (vivo && !tentativas) setErro(e?.response?.data?.error || e.message); else setCreditosCalc(false); });
    buscar();
    return () => { vivo = false; clearTimeout(timer); };
  }, []);

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (dados || VAZIO).filter((u) => {
      if (so === 'com_erro' && !u.n_erro) return false;
      if (so === 'limpas' && (u.n_erro || u.n_alerta)) return false;
      if (so === 'prazo' && !u.prazo_conexao) return false;
      if (so.startsWith('credito:') && !(u.avisos_credito || VAZIO).includes(so.slice(8))) return false;
      if (!q) return true;
      return [u.usina, u.titular, u.distribuidora, u.uc].some((x) => (x || '').toLowerCase().includes(q));
    });
  }, [dados, busca, so]);

  const linhasOrd = useMemo(() => {
    const col = COLS_USINA.find((c) => c.key === ord.col);
    if (!col) return linhas;
    const dir = ord.dir === 'desc' ? -1 : 1;
    const arr = [...linhas];
    arr.sort((a, b) => {
      let va = col.sort(a), vb = col.sort(b);
      if (typeof va === 'string' || typeof vb === 'string') {
        return String(va).localeCompare(String(vb), 'pt-BR') * dir;
      }
      return ((va || 0) - (vb || 0)) * dir;
    });
    return arr;
  }, [linhas, ord]);

  const clicarCol = (key) => setOrd((o) => (o.col === key ? { col: key, dir: o.dir === 'asc' ? 'desc' : 'asc' } : { col: key, dir: 'desc' }));

  const tot = useMemo(() => (dados || VAZIO).reduce((a, u) => ({
    usinas: a.usinas + 1, comErro: a.comErro + (u.n_erro ? 1 : 0),
    erros: a.erros + u.n_erro, valor: a.valor + (u.valor_erros || 0),
  }), { usinas: 0, comErro: 0, erros: 0, valor: 0 }), [dados]);

  // Exporta o que está na tela (respeita busca/filtro): aba "Resumo por usina" (1 linha/usina + TOTAIS)
  // e aba "Por distribuidora" (agregado). Reaproveita a lib xlsx (SheetJS), igual ao Excel da aba antiga.
  const exportarExcel = useCallback(() => {
    const rows = linhas;
    if (!rows.length) return;
    const T = rows.reduce((a, u) => ({
      nf: a.nf + (u.n_faturas || 0), e: a.e + (u.n_erro || 0), al: a.al + (u.n_alerta || 0),
      op: a.op + (u.n_oportunidade || 0), ve: a.ve + (u.valor_erros || 0), vo: a.vo + (u.valor_oportunidade || 0),
      comErro: a.comErro + (u.n_erro ? 1 : 0),
    }), { nf: 0, e: 0, al: 0, op: 0, ve: 0, vo: 0, comErro: 0 });

    const porUsina = rows.map((u) => ({
      Usina: u.usina || '', Titular: u.titular || '', Distribuidora: u.distribuidora || '', UC: u.uc || '',
      'Nº faturas': u.n_faturas || 0, '1ª fatura': mesBR(u.primeira_fatura), 'Última fatura': mesBR(u.ultima_fatura),
      Erros: u.n_erro || 0, Alertas: u.n_alerta || 0, Oportunidades: u.n_oportunidade || 0,
      'R$ em erro': Number((u.valor_erros || 0).toFixed(2)), 'R$ oportunidade': Number((u.valor_oportunidade || 0).toFixed(2)),
    }));
    porUsina.push({
      Usina: 'TOTAIS', Titular: '', Distribuidora: '', UC: '', 'Nº faturas': T.nf, '1ª fatura': '', 'Última fatura': '',
      Erros: T.e, Alertas: T.al, Oportunidades: T.op, 'R$ em erro': Number(T.ve.toFixed(2)), 'R$ oportunidade': Number(T.vo.toFixed(2)),
    });

    const porDistMap = {};
    rows.forEach((u) => {
      const k = u.distribuidora || '—';
      const g = porDistMap[k] || (porDistMap[k] = { usinas: 0, comErro: 0, faturas: 0, erros: 0, alertas: 0, ve: 0 });
      g.usinas += 1; g.faturas += (u.n_faturas || 0); if (u.n_erro) g.comErro += 1;
      g.erros += (u.n_erro || 0); g.alertas += (u.n_alerta || 0); g.ve += (u.valor_erros || 0);
    });
    const porDist = Object.entries(porDistMap).sort((a, b) => b[1].ve - a[1].ve).map(([k, g]) => ({
      Distribuidora: k, 'Nº usinas': g.usinas, 'Usinas com erro': g.comErro, 'Nº faturas': g.faturas,
      Erros: g.erros, Alertas: g.alertas, 'R$ em erro': Number(g.ve.toFixed(2)),
    }));
    porDist.push({
      Distribuidora: 'TOTAIS', 'Nº usinas': rows.length, 'Usinas com erro': T.comErro, 'Nº faturas': T.nf,
      Erros: T.e, Alertas: T.al, 'R$ em erro': Number(T.ve.toFixed(2)),
    });

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(porUsina);
    ws1['!cols'] = [{ wch: 28 }, { wch: 26 }, { wch: 16 }, { wch: 14 }, { wch: 9 }, { wch: 10 }, { wch: 12 }, { wch: 7 }, { wch: 8 }, { wch: 13 }, { wch: 13 }, { wch: 15 }];
    XLSX.utils.book_append_sheet(wb, ws1, 'Resumo por usina');
    const ws2 = XLSX.utils.json_to_sheet(porDist);
    ws2['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 15 }, { wch: 11 }, { wch: 8 }, { wch: 8 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'Por distribuidora');
    // Download robusto: gera o arquivo em memória e dispara por um <a> anexado ao DOM com o
    // MIME correto do xlsx. O XLSX.writeFile do SheetJS não anexa a âncora e usa MIME genérico,
    // o que algumas versões/políticas do Chrome ignoram silenciosamente (botão "não baixa nada").
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `usinas_resumo_${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, [linhas]);

  if (erro) return <div className="p-6 text-sm text-[var(--danger)]">Erro: {erro}</div>;
  if (!dados) return <div className="p-6 text-sm opacity-70">Carregando usinas…</div>;

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Usinas</h1>
          <div className="text-xs opacity-60">{tot.usinas} usinas · {tot.comErro} com possível irregularidade · {brl(tot.valor)} em erros</div>
        </div>
        <button onClick={exportarExcel} disabled={!linhas.length}
          className="px-3 py-1.5 rounded-md text-sm font-semibold border border-[var(--cpv2-border)] hover:border-[var(--accent)] disabled:opacity-40"
          title="Baixar Excel: resumo por usina (das que estão na tela) + aba por distribuidora">⬇ Excel</button>
      </div>

      <div className="flex flex-wrap gap-3 items-center text-xs">
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="buscar usina, titular, concessionária ou UC"
          className="px-3 py-1.5 rounded border border-[var(--cpv2-border)] bg-transparent min-w-[280px]" />
        <label className="inline-flex items-center gap-1.5"><span className="opacity-70">Mostrar:</span>
          <select value={so} onChange={(e) => setSo(e.target.value)} className="px-2 py-1 rounded border border-[var(--cpv2-border)] bg-transparent">
            <option value="todas">todas</option>
            <option value="com_erro">só com erro</option>
            <option value="limpas">sem apontamento</option>
            <option value="prazo">com prazo de conexão</option>
            {Object.entries(ROTULO_CREDITO).map(([t, rot]) => <option key={t} value={`credito:${t}`} disabled={creditosCalc}>créditos: {rot}</option>)}
          </select></label>
        <span className="opacity-60">{linhas.length} usina(s)</span>
        {creditosCalc && <span className="opacity-60">conferindo os créditos mês a mês…</span>}
      </div>

      <div className="w-full overflow-auto border border-[var(--cpv2-border)] rounded-lg" style={{ maxHeight: '72vh' }}>
        <table className="w-full text-xs" style={{ borderCollapse: 'separate', borderSpacing: 0 }}>
          <thead>
            <tr>
              {COLS_USINA.map((c) => {
                const ativo = ord.col === c.key;
                return (
                  <th key={c.key} onClick={() => clicarCol(c.key)}
                    className="px-2.5 py-2 border-b border-[var(--cpv2-border)] cursor-pointer select-none whitespace-nowrap hover:text-[var(--accent)]"
                    style={{ textAlign: c.num ? 'right' : 'left', position: 'sticky', top: 0, zIndex: 1,
                      background: 'var(--cpv2-surface)', color: ativo ? 'var(--accent)' : undefined, fontWeight: 600 }}
                    title="clique para ordenar">
                    {c.rotulo}{ativo ? (ord.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {linhasOrd.map((u, i) => (
              <tr key={u.chave} onClick={() => onAbrir(u)}
                className="cursor-pointer hover:bg-[var(--cpv2-surface)]"
                style={{ background: i % 2 ? 'color-mix(in srgb, var(--cpv2-border) 16%, transparent)' : undefined }}>
                {COLS_USINA.map((c) => (
                  <td key={c.key} className="px-2.5 py-1.5 border-b border-[var(--cpv2-border)] whitespace-nowrap"
                    style={{ textAlign: c.num ? 'right' : 'left', fontVariantNumeric: c.num ? 'tabular-nums' : undefined }}>
                    {c.cell(u)}
                  </td>
                ))}
              </tr>
            ))}
            {!linhasOrd.length && (
              <tr><td colSpan={COLS_USINA.length} className="p-4 text-center opacity-60">nenhuma usina com esse filtro</td></tr>
            )}
          </tbody>
          {linhasOrd.length > 0 && (
            <tfoot>
              {(() => {
                const T = linhas.reduce((a, u) => ({
                  nf: a.nf + (u.n_faturas || 0), e: a.e + (u.n_erro || 0), al: a.al + (u.n_alerta || 0),
                  op: a.op + (u.n_oportunidade || 0), ve: a.ve + (u.valor_erros || 0), vo: a.vo + (u.valor_oportunidade || 0),
                }), { nf: 0, e: 0, al: 0, op: 0, ve: 0, vo: 0 });
                return (
                  <tr style={{ fontWeight: 700 }}>
                    {COLS_USINA.map((c, ci) => (
                      <td key={c.key} className="px-2.5 py-2 whitespace-nowrap"
                        style={{ textAlign: c.num ? 'right' : 'left', fontVariantNumeric: c.num ? 'tabular-nums' : undefined,
                          position: 'sticky', bottom: 0, background: 'var(--cpv2-surface)', borderTop: '2px solid var(--cpv2-border)' }}>
                        {ci === 0 ? `TOTAIS · ${linhas.length} usina(s)` : (c.total ? c.total(T) : '')}
                      </td>
                    ))}
                  </tr>
                );
              })()}
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// ---------- LINHA DO TEMPO DE EVENTOS (Fase 2) ----------
const ICONE_EVENTO = {
  primeira_fatura: '🧾', ultima_fatura: '🧾', fatura: '🧾',
  construcao: '🏗️', obra_rede: '🔌', usina_full: '⚡', cod: '📈',
  energizacao: '⚡', ligacao: '🔌', vistoria: '🔎', documento: '📎',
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

      {d && d.alerta_ciclo && (
        <div className="rounded-lg p-3 border" style={{ borderColor: '#b45309', background: 'rgba(180,83,9,0.08)' }}>
          <div className="text-sm font-semibold" style={{ color: '#b45309' }}>
            ⚠ {d.alerta_ciclo === 'saldo_sem_geracao' ? 'Saldo na 1ª fatura sem geração' : 'Faturando antes da ligação'}
          </div>
          <div className="text-xs mt-0.5">{d.texto_ciclo}</div>
          <div className="text-[11px] mt-1 opacity-80 flex flex-wrap gap-x-3">
            <span>Ligação (âncora): <b>{mesBR(d.ligacao_ancora)}</b></span>
            {d.saldo_primeira_fatura ? <span>Saldo acumulado: <b>{num(d.saldo_primeira_fatura)} kWh</b></span> : null}
            <span>Injetado no mês da 1ª fatura: <b>{num(d.injetada_primeira_fatura)} kWh</b></span>
          </div>
          {d.faturas && d.faturas.length > 0 && (
            <button type="button" onClick={() => onAbrirFatura(d.faturas[0], d)}
              className="mt-2 text-xs rounded-md px-2 py-1 border hover:opacity-80"
              style={{ borderColor: '#b45309', color: '#b45309' }}>
              Ver fatura que comprova (1ª — {mesBR(d.faturas[0].mes_referencia)})
            </button>
          )}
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

      {d && <PrazosConexao prazos={d.prazos} />}

      {d && <BalancoUsina chave={usinaLista.chave} onAbrirFatura={(id) => {
        const f = d.faturas.find((x) => x.id_fatura === id);
        if (f) onAbrirFatura(f, d);
      }} />}

      {d && d.documentos && d.documentos.length > 0 && (
        <div className={cardCls}>
          <div className="text-sm font-semibold mb-2">Documentos da usina ({d.documentos.length})</div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
            {d.documentos.map((doc, i) => (
              <div key={i} className="rounded-md border border-[var(--cpv2-border)] px-2 py-1.5">
                {ehURL(doc.url)
                  ? <a href={doc.url} target="_blank" rel="noreferrer" className="text-xs font-medium break-words text-[var(--accent)] hover:underline">📄 {doc.nome}</a>
                  : <div className="text-xs font-medium break-words">{doc.nome}</div>}
                <div className="text-[11px] opacity-60 flex justify-between gap-2">
                  <span className="break-words">{doc.tipo || '—'}{ehURL(doc.url) ? '' : ' · arquivo ainda não trazido do portal'}</span>
                  {doc.data_upload && <span className="shrink-0">{mesBR(doc.data_upload)}</span>}
                </div>
                {doc.indice && <div className="text-[11px] font-semibold mt-1 break-words">{doc.indice}</div>}
                {doc.resumo && <div className="text-[11px] opacity-80 break-words whitespace-pre-line">{doc.resumo}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- FATURA MONTADA (Fase 3) ----------
// Remonta a fatura da usina campo a campo (cabeçalho, medições, demanda, GD, tributos, itens,
// histórico) com os campos do erro DESTACADOS. Fonte: GET /usinas/fatura?id= (FATURA_USINA*).
const vMoney = (v) => (v === null || v === undefined ? '—' : brl(v));
const vNum = (v, d = 2) => (v === null || v === undefined ? '—' : num(v, d));
const vTxt = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const ehURL = (s) => /^https?:\/\//.test(String(s || ''));

// Célula rótulo/valor; `erro` desenha a moldura de destaque.
function Campo({ rotulo, valor, erro = false }) {
  return (
    <div className={`rounded-md px-2 py-1.5 border ${erro ? '' : 'border-[var(--cpv2-border)]'}`}
      style={erro ? { borderColor: '#dc2626', background: 'rgba(220,38,38,0.07)' } : undefined}>
      <div className="text-[10px] uppercase tracking-wide opacity-55">{rotulo}</div>
      <div className="text-xs font-semibold break-words">{valor}</div>
    </div>
  );
}
function Secao({ titulo, children, n }) {
  if (n === 0) return null;
  return (
    <div className="mt-3">
      <div className="text-xs font-bold uppercase tracking-wide opacity-70 mb-1.5">{titulo}</div>
      {children}
    </div>
  );
}
const NIVEL_COR = { ERRO: '#dc2626', ALERTA: '#d97706', OPORTUNIDADE: '#16a34a' };

function ModalFaturaUsina({ fatura, usina, onClose }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let vivo = true;
    setD(null); setErro('');
    apiClient.get('/api/v1/usinas/fatura', { params: { id: fatura.id_fatura } })
      .then(({ data }) => { if (vivo) setD(data); })
      .catch((e) => { if (vivo) setErro(e?.response?.data?.error || e.message); });
    return () => { vivo = false; };
  }, [fatura.id_fatura]);

  const ap = d?.apontamento;
  // texto agregado dos achados (minúsculo) p/ destacar os itens citados no erro.
  const textoErro = useMemo(
    () => (ap?.achados || VAZIO).map((a) => (a.detalhe || '').toLowerCase()).join(' | '),
    [ap],
  );
  const itemEhErro = useCallback((it) => {
    const comp = String(it.componente || '').toLowerCase().trim();
    if (comp && comp.length >= 3 && textoErro.includes(comp)) return true;
    const desc = String(it.descricao || '').toLowerCase().trim();
    return !!(desc && desc.length >= 4 && textoErro.includes(desc));
  }, [textoErro]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 overflow-y-auto" onClick={onClose}>
      <div className="w-[min(1040px,96vw)] my-4 rounded-xl bg-[var(--cpv2-surface)] border border-[var(--cpv2-border)]"
        onClick={(e) => e.stopPropagation()}>
        {/* cabeçalho */}
        <div className="flex items-start justify-between gap-4 p-4 border-b border-[var(--cpv2-border)]">
          <div className="min-w-0">
            <div className="text-lg font-bold truncate">{usina.usina || d?.titular || usina.titular}</div>
            <div className="text-xs opacity-70">
              {(d?.distribuidora_sigla || usina.distribuidora)} · UC {d?.uc || usina.uc}
              {d?.instalacao && d.instalacao !== (d?.uc) ? ` · inst. ${d.instalacao}` : ''} · ref. {mesBR(d?.mes_referencia || fatura.mes_referencia)}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
              {[d?.grupo && `${d.grupo}${d.subgrupo ? ` ${d.subgrupo}` : ''}`, d?.modalidade_tarifaria, d?.modalidade_gd,
                d?.metodo && `extração ${d.metodo}`, d?.sefaz_situacao && `SEFAZ: ${d.sefaz_situacao}`]
                .filter(Boolean).map((t) => (
                  <span key={t} className="px-2 py-0.5 rounded-full border border-[var(--cpv2-border)] opacity-80">{t}</span>
                ))}
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wide opacity-55">total a pagar</div>
              <div className="text-lg font-extrabold">{vMoney(d?.total_a_pagar ?? fatura.total_a_pagar)}</div>
              {d?.data_vencimento && <div className="text-[11px] opacity-60">venc. {new Date(d.data_vencimento).toLocaleDateString('pt-BR')}</div>}
            </div>
            <button onClick={onClose} className="text-sm opacity-70 hover:opacity-100">✕</button>
          </div>
        </div>

        <div className="p-4">
          {erro && <div className="text-sm text-[var(--danger)]">Erro: {erro}</div>}
          {!d && !erro && <div className="text-sm opacity-70">montando a fatura…</div>}

          {d && (
            <>
              {/* o erro em destaque */}
              <div className="rounded-lg p-3 border" style={{
                borderColor: ap?.achados?.length ? '#dc2626' : 'var(--cpv2-border)',
                background: ap?.achados?.length ? 'rgba(220,38,38,0.06)' : 'transparent',
              }}>
                <div className="text-sm font-bold mb-1">Apontamentos desta fatura</div>
                {!ap?.achados?.length && <div className="text-xs opacity-70">Nenhum apontamento — fatura sem erro detectado pelas regras.</div>}
                {(ap?.achados || VAZIO).map((a, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs py-0.5">
                    <span className="shrink-0 px-1.5 py-0.5 rounded font-bold text-white" style={{ background: NIVEL_COR[a.nivel] || '#64748b' }}>{a.codigo}</span>
                    <span className="opacity-90">{a.detalhe}{a.valor > 0 ? <b> — {brl(a.valor)}</b> : null}</span>
                  </div>
                ))}
                {ap?.valor_erros > 0 && <div className="mt-1 text-xs font-semibold" style={{ color: '#dc2626' }}>Total em erro: {brl(ap.valor_erros)}</div>}
              </div>

              {/* identificação & documento fiscal */}
              <Secao titulo="Identificação & documento fiscal" n={1}>
                <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
                  <Campo rotulo="Titular" valor={vTxt(d.titular)} />
                  <Campo rotulo="CNPJ/CPF" valor={vTxt(d.titular_cnpj_cpf)} />
                  <Campo rotulo="Classificação" valor={vTxt(d.classificacao)} />
                  <Campo rotulo="Distribuidora" valor={vTxt(d.distribuidora || d.distribuidora_sigla)} />
                  <Campo rotulo="NF nº / série" valor={d.nf_numero ? `${d.nf_numero}${d.nf_serie ? ` / ${d.nf_serie}` : ''}` : '—'} />
                  <Campo rotulo="Emissão" valor={d.data_emissao ? new Date(d.data_emissao).toLocaleDateString('pt-BR') : '—'} />
                  <Campo rotulo="Chave de acesso" valor={vTxt(d.nf_chave_acesso)} />
                </div>
              </Secao>

              {/* período & medições */}
              <Secao titulo="Período & medição" n={1}>
                <div className="grid gap-1.5 mb-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
                  <Campo rotulo="Leitura anterior" valor={d.leitura_anterior ? new Date(d.leitura_anterior).toLocaleDateString('pt-BR') : '—'} />
                  <Campo rotulo="Leitura atual" valor={d.leitura_atual ? new Date(d.leitura_atual).toLocaleDateString('pt-BR') : '—'} />
                  <Campo rotulo="Dias faturados" valor={d.dias_faturados || '—'} />
                </div>
                {d.medicoes.length > 0 && (
                  <TabelaUsina cabecalho={['Grandeza', 'Posto', 'Medidor', 'Leit. ant.', 'Leit. atu.', 'Const.', 'Consumo', 'FP']}
                    linhas={d.medicoes.map((m) => [vTxt(m.grandeza), vTxt(m.posto), vTxt(m.medidor),
                      vNum(m.leitura_anterior), vNum(m.leitura_atual), vNum(m.constante), vNum(m.consumo), vNum(m.fator_potencia, 3)])} />
                )}
              </Secao>

              {/* demanda */}
              <Secao titulo="Demanda" n={d.demanda.length}>
                <TabelaUsina cabecalho={['Tipo', 'Posto', 'Contratada (kW)', 'Medida (kW)', 'Faturada (kW)', 'Ultrapass. (kW)']}
                  linhas={d.demanda.map((x) => [vTxt(x.tipo), vTxt(x.posto), vNum(x.contratada_kw, 3), vNum(x.medida_kw, 3),
                    vNum(x.faturada_kw, 3), vNum(x.ultrapassagem_kw, 3)])}
                  destaque={d.demanda.map((x) => x.ultrapassagem_kw > 0)} />
              </Secao>

              {/* GD / compensação */}
              <Secao titulo="Geração distribuída / compensação" n={1}>
                <div className="grid gap-1.5 mb-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
                  <Campo rotulo="Energia injetada (kWh)" valor={vNum(d.kwh_injetada_total, 3)} />
                  <Campo rotulo="Energia compensada (kWh)" valor={vNum(d.kwh_compensada_total, 3)} />
                  <Campo rotulo="Demanda de geração (kW)" valor={vNum(d.demanda_geracao_kw, 3)} />
                </div>
                {d.gd.length > 0 && (
                  <TabelaUsina cabecalho={['Tipo', 'Posto', 'kWh', 'Ref.', 'UC beneficiária', 'Detalhe']}
                    linhas={d.gd.map((g) => [vTxt(g.tipo), vTxt(g.posto), vNum(g.kwh, 3), vTxt(g.mes_ref), vTxt(g.uc_beneficiaria), vTxt(g.rotulo)])} />
                )}
              </Secao>

              {/* tributos & totais */}
              <Secao titulo="Tributos & totais" n={1}>
                <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
                  <Campo rotulo="Total da nota" valor={vMoney(d.total_nota_fiscal)} />
                  <Campo rotulo="ICMS" valor={vMoney(d.total_icms)} />
                  <Campo rotulo="PIS" valor={vMoney(d.total_pis)} />
                  <Campo rotulo="COFINS" valor={vMoney(d.total_cofins)} />
                  <Campo rotulo="COSIP/CIP" valor={vMoney(d.cosip)} />
                  <Campo rotulo="Soma dos itens" valor={vMoney(d.soma_itens)} />
                  <Campo rotulo="Total a pagar" valor={vMoney(d.total_a_pagar)} />
                </div>
              </Secao>

              {/* itens da fatura — linhas citadas no erro ficam destacadas */}
              <Secao titulo={`Itens da fatura (${d.itens.length})`} n={d.itens.length}>
                <TabelaUsina cabecalho={['Descrição', 'Componente', 'Posto', 'Qtd', 'Tarifa', 'Valor (R$)']}
                  linhas={d.itens.map((it) => [vTxt(it.descricao), vTxt(it.componente), vTxt(it.posto),
                    vNum(it.quantidade, 3), vNum(it.tarifa, 6), vMoney(it.valor)])}
                  destaque={d.itens.map(itemEhErro)}
                  alinhaDir={[3, 4, 5]} />
              </Secao>

              {/* histórico impresso */}
              <Secao titulo="Histórico impresso de consumo" n={d.historico.length}>
                <TabelaUsina cabecalho={['Mês', 'Série', 'Posto', 'Valor', 'Un.', 'Pela média']}
                  linhas={d.historico.map((h) => [vTxt(h.mes), vTxt(h.serie), vTxt(h.posto), vNum(h.valor), vTxt(h.unidade), h.faturado_pela_media ? 'sim' : ''])}
                  destaque={d.historico.map((h) => !!h.faturado_pela_media)} />
              </Secao>

              {/* ações */}
              <div className="mt-4 flex flex-wrap gap-2 items-center">
                <button onClick={async () => { const m = await abrirDossie('usinas', fatura.id_fatura); if (m) setMsg(m); }}
                  className="px-3 py-1.5 rounded-md text-white text-sm font-semibold" style={{ background: 'var(--accent)' }}>📑 Dossiê (PDF)</button>
                {ehURL(d.link_drive) && (
                  <a href={d.link_drive} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-md text-sm font-semibold border border-[var(--cpv2-border)]">🔗 Abrir fatura original</a>
                )}
                {msg && <span className="text-xs text-[var(--danger)]">{msg}</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Tabela compacta reutilizável. `destaque[i]=true` pinta a linha de vermelho; `alinhaDir` = índices de coluna à direita.
function TabelaUsina({ cabecalho, linhas, destaque = VAZIO, alinhaDir = VAZIO }) {
  if (!linhas.length) return null;
  const dir = new Set(alinhaDir);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px]" style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr className="opacity-60">
            {cabecalho.map((h, i) => (
              <th key={i} className="text-left font-semibold px-2 py-1 border-b border-[var(--cpv2-border)]"
                style={dir.has(i) ? { textAlign: 'right' } : undefined}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((ln, ri) => (
            <tr key={ri} style={destaque[ri] ? { background: 'rgba(220,38,38,0.08)' } : undefined}>
              {ln.map((cel, ci) => (
                <td key={ci} className="px-2 py-1 border-b border-[var(--cpv2-border)]"
                  style={{ textAlign: dir.has(ci) ? 'right' : 'left', fontVariantNumeric: dir.has(ci) ? 'tabular-nums' : undefined,
                    fontWeight: destaque[ri] && ci === 0 ? 700 : undefined }}>{cel}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- PÁGINA ----------
export default function Usinas() {
  const [sel, setSel] = useState(null);       // usina da lista selecionada
  const [fatura, setFatura] = useState(null); // { fatura, usina } para o modal
  const voltar = useCallback(() => setSel(null), []);

  return (
    // Define as variáveis --cpv2-* (usadas pela lista, dossiê e modal) a partir do tema
    // global. Sem isso ficam indefinidas fora do .cpv2-root e o fundo/bordas ficam
    // transparentes (ex.: o modal da fatura aparecia translúcido sobre o overlay).
    <div className="p-4 md:p-6 w-full"
      style={{ '--cpv2-surface': 'var(--card)', '--cpv2-border': 'var(--panel-border)' }}>
      {!sel
        ? <ListaUsinas onAbrir={setSel} />
        : <DossieUsina usinaLista={sel} onVoltar={voltar}
            onAbrirFatura={(f, d) => setFatura({ fatura: f, usina: { ...sel, ...d } })} />}
      {fatura && <ModalFaturaUsina fatura={fatura.fatura} usina={fatura.usina} onClose={() => setFatura(null)} />}
    </div>
  );
}
