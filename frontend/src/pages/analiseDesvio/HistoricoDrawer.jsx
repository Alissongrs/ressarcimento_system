// src/pages/analiseDesvio/HistoricoDrawer.jsx
import { useEffect, useMemo, useState, useCallback } from 'react';
import { avisarErro } from '../../lib/avisarErro.js';
import apiClient from '../../services/apiClient';
import { fmtMesRef, fmtCurrency, obterFlagsExibicao } from './comum.js';
import { MiniChart } from './Graficos.jsx';

export function HistoricoDrawer({ uc, onClose }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Comparação de medidores entre faturas com F04 e a próxima cronológica
  const [analisando, setAnalisando] = useState(false);
  const [resultadoComp, setResultadoComp] = useState(null); // { uc, comparacoes: [...] }
  const [erroComp, setErroComp] = useState('');
  const [tempoDecorrido, setTempoDecorrido] = useState(0);

  // Verificação F05 — leituras anterior/atual entre faturas consecutivas
  const [verificandoF05, setVerificandoF05] = useState(false);
  const [resultadoF05, setResultadoF05] = useState(null);
  const [erroF05, setErroF05] = useState('');
  const [tempoF05, setTempoF05] = useState(0);

  // Filtro da tabela "TODAS AS FATURAS": por padrão mostra só as faturas com
  // pelo menos uma flag F01-F05 (a "fatura indicada como desvio"). Toggle pra
  // mostrar todas se o usuário quiser auditar o histórico inteiro da UC.
  const [somenteComDesvio, setSomenteComDesvio] = useState(true);

  // Cronômetro: roda enquanto analisando=true, atualiza a cada 100ms
  useEffect(() => {
    if (!analisando) return;
    const inicio = Date.now();
    setTempoDecorrido(0);
    const intervalId = setInterval(() => {
      setTempoDecorrido((Date.now() - inicio) / 1000);
    }, 100);
    return () => clearInterval(intervalId);
  }, [analisando]);

  const handleCompararMedidores = useCallback(async () => {
    if (!uc) return;
    setAnalisando(true); setErroComp(''); setResultadoComp(null);
    try {
      const r = await apiClient.get(`/api/v1/faturas/uc/${encodeURIComponent(uc)}/comparar-medidores`);
      setResultadoComp(r.data);
    } catch (e) {
      setErroComp(e?.response?.data?.error || 'Falha ao comparar medidores.');
    } finally {
      setAnalisando(false);
    }
  }, [uc]);

  // Cronômetro F05
  useEffect(() => {
    if (!verificandoF05) return;
    const inicio = Date.now();
    setTempoF05(0);
    const intervalId = setInterval(() => {
      setTempoF05((Date.now() - inicio) / 1000);
    }, 100);
    return () => clearInterval(intervalId);
  }, [verificandoF05]);

  const handleVerificarF05 = useCallback(async () => {
    if (!uc) return;
    setVerificandoF05(true); setErroF05(''); setResultadoF05(null);
    try {
      const r = await apiClient.get(`/api/v1/faturas/uc/${encodeURIComponent(uc)}/comparar-leituras`);
      setResultadoF05(r.data);
    } catch (e) {
      setErroF05(e?.response?.data?.error || 'Falha ao verificar F05.');
    } finally {
      setVerificandoF05(false);
    }
  }, [uc]);

  // Aprovar/Desaprovar F04 numa fatura específica.
  // Em sucesso, recarrega o histórico para refletir o novo estado.
  const recarregarHistorico = useCallback(() => {
    if (!uc) return;
    apiClient.get('/api/v1/faturas/fde-uc-historico', { params: { uc } })
      .then(r => setRows(r.data?.rows ?? []))
      .catch((e) => avisarErro('Não consegui atualizar o histórico: a tela mostra os dados anteriores.', e));
  }, [uc]);

  const handleAprovarF04 = useCallback(async (idFatura) => {
    if (!idFatura) return;
    try {
      await apiClient.post(`/api/v1/faturas/${idFatura}/f04/aprovar`);
      recarregarHistorico();
    } catch (e) {
      alert(e?.response?.data?.error || 'Falha ao aprovar F04.');
    }
  }, [recarregarHistorico]);

  const handleDesaprovarF04 = useCallback(async (idFatura) => {
    if (!idFatura) return;
    if (!window.confirm('Desaprovar remove o apontamento F04 desta fatura. Confirma?')) return;
    try {
      await apiClient.post(`/api/v1/faturas/${idFatura}/f04/desaprovar`);
      recarregarHistorico();
    } catch (e) {
      alert(e?.response?.data?.error || 'Falha ao desaprovar F04.');
    }
  }, [recarregarHistorico]);

  // Fonte: FATURA_DADOS_EXTRAIDOS (db_ressarcimento)
  useEffect(() => {
    if (!uc) return;
    setLoading(true); setError('');
    apiClient.get('/api/v1/faturas/fde-uc-historico', { params: { uc } })
      .then(r => setRows(r.data?.rows ?? []))
      .catch(() => setError('Erro ao carregar histórico'))
      .finally(() => setLoading(false));
  }, [uc]);

  const data = useMemo(() => {
    return [...rows]
      .map(r => {
        // mes é mantido em 'YYYY-MM' apenas como chave de ordenação cronológica
        // (localeCompare ordena corretamente em ASCII). O que vai pra tela é
        // mesLabel ('MM/YYYY') — display amigável.
        const mesYM = String(r.mes ?? r.Mes_Ref ?? '').slice(0, 7);
        return ({
        mes:           mesYM,
        mesLabel:      fmtMesRef(mesYM),
        valor:         parseFloat(r.RS_Total_Fatura ?? 0) || 0,
        kwhTotal:      parseFloat(r.KWH_Total ?? 0) || 0,         // compat: prioriza confirmado, fallback histórico
        kwhConfirmado: parseFloat(r.kwh_confirmado ?? 0) || 0,    // novo: só fatura própria
        kwhHistorico:  parseFloat(r.kwh_historico ?? 0) || 0,     // novo: média de históricos embutidos
        fonte:         String(r.fonte ?? ''),                      // "fatura" | "historico" | "fatura+historico"
        link:          String(r.Link ?? '').trim(),
        id:            r.id,
        // Identificação da fatura — exibida no tooltip pra o usuário comparar
        // visualmente com o nº fiscal impresso no PDF que abrir. Se não bater,
        // o link_fatura está cruzado para essa fatura.
        numeroFatura:  String(r.numero_fatura ?? '').trim(),
        // Motor SQL — flags F01-F05 + detalhes
        medidor:       String(r.medidor ?? ''),
        flagF01:       Number(r.flag_f01 ?? 0),
        flagF02:       Number(r.flag_f02 ?? 0),
        flagF03:       Number(r.flag_f03 ?? 0),
        flagF04:       Number(r.flag_f04 ?? 0),
        flagF05:       Number(r.flag_f05 ?? 0),
        f04Aprovado:   String(r.f04_aprovado ?? ''), // "true" | "false" | ""
        decisaoFinal:        String(r.decisao_final ?? ''),       // 'CONFIRMADO' | 'REFUTADO' | 'INCONCLUSIVO' | ''
        fichasConfirmadasRaw: String(r.fichas_confirmadas ?? ''), // JSON array como string
        detalheF02:    String(r.detalhe_f02 ?? ''),
        detalheF03:    String(r.detalhe_f03 ?? ''),
        detalheF04:    String(r.detalhe_f04 ?? ''),
        detalheF05:    String(r.detalhe_f05 ?? ''),
        tarifaKwh:        parseFloat(r.tarifa_kwh ?? 0) || 0,
        ressarcimentoEst: parseFloat(r.ressarcimento_estimado ?? 0) || 0,
        fichasMotor:   String(r.fichas_aplicadas ?? ''),
        classificacaoHist: String(r.classificacao_historico ?? ''), // advisory: ELEVADO_REAL|DENTRO_DO_HISTORICO|SAZONAL
        observacaoAuditado: String(r.observacao_auditado ?? ''), // nota de verificação do analista (editável, sobrevive ao rebuild)
        });
      })
      .filter(d => d.mes)
      .sort((a, b) => a.mes.localeCompare(b.mes));
  }, [rows]);

  const mediaValor    = useMemo(() => { const vs = data.filter(d => d.valor > 0).map(d => d.valor);       return vs.length ? vs.reduce((a,b)=>a+b,0)/vs.length : 0; }, [data]);
  const mediaKwhTotal = useMemo(() => {
    // Média prioriza kwh_confirmado; se a coluna estiver vazia, usa kwhTotal (que já tem fallback do histórico)
    const vs = data.filter(d => d.kwhConfirmado > 0).map(d => d.kwhConfirmado);
    if (vs.length) return vs.reduce((a,b)=>a+b,0)/vs.length;
    const vsTotal = data.filter(d => d.kwhTotal > 0).map(d => d.kwhTotal);
    return vsTotal.length ? vsTotal.reduce((a,b)=>a+b,0)/vsTotal.length : 0;
  }, [data]);

  // Para cada fatura, anexa a média da UC EXCLUINDO ela própria — esse é o
  // baseline correto pra calcular "desvio da fatura específica vs histórico".
  // A média geral (mediaValor / mediaKwhTotal) inclui a fatura suspeita, então
  // dilui o pico (ex: pico 500 + 5x100 → média 167, desvio +200% em vez de +400%).
  // Mostramos os dois no tooltip pra o usuário comparar.
  const dataComBaseline = useMemo(() => {
    const valVs = data.filter(d => d.valor > 0);
    const kwhVs = data.filter(d => d.kwhConfirmado > 0);
    const sumVal = valVs.reduce((a, d) => a + d.valor, 0);
    const sumKwh = kwhVs.reduce((a, d) => a + d.kwhConfirmado, 0);
    return data.map(d => {
      const nVal = valVs.length - (d.valor > 0 ? 1 : 0);
      const nKwh = kwhVs.length - (d.kwhConfirmado > 0 ? 1 : 0);
      const baselineValor = nVal > 0 ? (sumVal - (d.valor > 0 ? d.valor : 0)) / nVal : 0;
      const baselineKwh   = nKwh > 0 ? (sumKwh - (d.kwhConfirmado > 0 ? d.kwhConfirmado : 0)) / nKwh : 0;
      return { ...d, baselineValor, baselineKwh };
    });
  }, [data]);

  const handleBarClick = useCallback((p) => {
    const link = p?.payload?.link;
    if (!link) { alert('Esta fatura não tem PDF vinculado.'); return; }
    window.open(link, '_blank', 'noopener,noreferrer');
  }, []);

  const fmtKwh = (v) => `${v.toLocaleString('pt-BR')} kWh`;

  return (
    <div className="fixed inset-0 z-[9999] flex justify-end bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-3xl bg-[var(--cpv2-surface-2)] flex flex-col border-l border-[var(--cpv2-border)] h-full"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--cpv2-border)]"
          style={{ background: 'var(--gradient-primary)' }}>
          <div>
            <div className="text-white font-bold text-sm">Histórico da UC — FATURA_DADOS_EXTRAIDOS</div>
            <div className="text-white/50 text-xs font-mono mt-0.5">{uc}</div>
          </div>
          <button onClick={onClose} className="text-white/60 hover:text-white text-xl leading-none px-2">×</button>
        </div>

        <div className="flex-1 overflow-auto p-5 space-y-3">
          {loading && <div className="text-sm opacity-60 py-8 text-center">Carregando histórico...</div>}
          {error   && <div className="text-sm text-[var(--danger)] py-8 text-center">{error}</div>}
          {!loading && !error && data.length === 0 && (
            <div className="text-sm opacity-60 py-8 text-center">Sem histórico disponível para esta UC.</div>
          )}
          {!loading && !error && data.length > 0 && (
            <>
              {/* Scroll horizontal compartilhado: uma única barra embaixo arrasta
                  os dois gráficos juntos, mantendo os meses sempre alinhados. */}
              <div
                style={{
                  overflowX: 'auto', overflowY: 'hidden',
                  scrollbarWidth: 'thin', scrollbarColor: 'color-mix(in srgb, var(--fg) 40%, transparent) transparent',
                }}
                className="space-y-3"
              >
                <MiniChart
                  noScroll
                  titulo="VALOR DA FATURA · clique numa barra para abrir o PDF"
                  dados={dataComBaseline} dataKey="valor" cor="var(--accent)"
                  onBarClick={handleBarClick} formatTip={fmtCurrency} media={mediaValor}
                  baselineKey="baselineValor"
                />
                <MiniChart
                  noScroll
                  titulo="kWh CONSUMIDO — confirmado (fatura) vs histórico (referência de outras faturas)"
                  dados={dataComBaseline}
                  dataKey="kwhConfirmado" cor="var(--warning)"
                  dataKey2="kwhHistorico" cor2="color-mix(in srgb, var(--fg) 55%, transparent)"
                  label1="confirmado" label2="histórico"
                  onBarClick={handleBarClick} formatTip={fmtKwh} media={mediaKwhTotal}
                  baselineKey="baselineKwh"
                />
              </div>

              {/* Bloco — Comparar números de medidor entre faturas com F04 */}
              {(() => {
                const totalF04 = data.filter(d => d.flagF04 === 1 && d.id).length;
                if (totalF04 === 0) return null;
                return (
                  <div className="rounded-lg border-2 border-[color-mix(in_srgb,#7c6f9c_30%,transparent)] bg-[color-mix(in_srgb,#7c6f9c_5%,transparent)] p-3">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#7c6f9c] font-bold">🔄 Apontamento de medidor (F04)</span>
                        <span className="opacity-60">
                          {totalF04} fatura{totalF04 > 1 ? 's' : ''} com flag de troca
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCompararMedidores}
                        disabled={analisando}
                        className="text-[11px] font-semibold px-3 py-1.5 rounded border border-[color-mix(in_srgb,#7c6f9c_40%,transparent)] bg-[color-mix(in_srgb,#7c6f9c_10%,transparent)] text-[#7c6f9c] hover:bg-[color-mix(in_srgb,#7c6f9c_20%,transparent)] transition-colors disabled:opacity-70 flex items-center gap-2"
                      >
                        {analisando ? (
                          <>
                            <span className="inline-block animate-spin">⏳</span>
                            <span>Analisando…</span>
                            <span className="font-mono tabular-nums opacity-80">{tempoDecorrido.toFixed(1)}s</span>
                          </>
                        ) : (
                          '🔍 Analisar números de medidor'
                        )}
                      </button>
                    </div>

                    {erroComp && (
                      <div className="mt-2 text-xs text-[var(--danger)]">{erroComp}</div>
                    )}

                    {resultadoComp && Array.isArray(resultadoComp.comparacoes) && resultadoComp.comparacoes.length > 0 && (
                      <div className="mt-3 rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] overflow-hidden">
                        <table className="w-full text-xs">
                          <thead className="bg-[var(--cpv2-surface)]">
                            <tr>
                              <th className="px-3 py-2 text-left">Mês apontada</th>
                              <th className="px-3 py-2 text-left">Medidor</th>
                              <th className="px-2 py-2 text-center opacity-40">→</th>
                              <th className="px-3 py-2 text-left">Mês seguinte</th>
                              <th className="px-3 py-2 text-left">Medidor</th>
                              <th className="px-3 py-2 text-left">Veredicto</th>
                              <th className="px-3 py-2 text-center">Ação</th>
                            </tr>
                          </thead>
                          <tbody>
                            {resultadoComp.comparacoes.map((c, i) => {
                              const pill = {
                                falso_positivo: { bg: 'var(--success)', label: '✗ Falso positivo' },
                                troca_real:     { bg: '#7c6f9c', label: '✓ Troca real' },
                                sem_dados:      { bg: 'color-mix(in srgb, var(--fg) 45%, var(--card))', label: '? Sem dados' },
                                sem_proxima:    { bg: 'var(--warning)', label: '⚠ Sem próxima' },
                              }[c.veredicto] || { bg: 'color-mix(in srgb, var(--fg) 45%, var(--card))', label: c.veredicto };
                              // Estado atual da fatura no histórico (após eventual aprovação)
                              const linhaData = data.find(d => d.id === c.id_apontada);
                              const aprovado    = linhaData?.f04Aprovado === 'true';
                              const desaprovado = linhaData?.flagF04 !== 1; // F04 já removido
                              return (
                                <tr key={i} className="border-t border-[var(--cpv2-border)]">
                                  <td className="px-3 py-2 font-mono">{c.mes_apontada || '—'}</td>
                                  <td className="px-3 py-2 font-mono">
                                    {c.medidor_apontada || <span className="opacity-30">—</span>}
                                  </td>
                                  <td className="px-2 py-2 text-center opacity-40">→</td>
                                  <td className="px-3 py-2 font-mono">{c.mes_proxima || <span className="opacity-30">—</span>}</td>
                                  <td className="px-3 py-2 font-mono">
                                    {c.medidor_proxima || <span className="opacity-30">—</span>}
                                  </td>
                                  <td className="px-3 py-2">
                                    <div className="flex flex-col gap-1">
                                      <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold text-white whitespace-nowrap w-fit"
                                            style={{ background: pill.bg }}>
                                        {pill.label}
                                      </span>
                                      <span className="text-[10px] opacity-60">{c.motivo}</span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2 text-center">
                                    {aprovado ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-[var(--success)] border border-[color-mix(in_srgb,var(--success)_40%,transparent)]">
                                        ✅ Aprovado
                                      </span>
                                    ) : desaprovado ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold bg-[color-mix(in_srgb,var(--fg)_15%,transparent)] text-[color-mix(in_srgb,var(--fg)_55%,transparent)] border border-[color-mix(in_srgb,var(--fg)_40%,transparent)]">
                                        ⊘ Desaprovado
                                      </span>
                                    ) : (
                                      <div className="flex flex-col gap-1 items-center">
                                        <button
                                          type="button"
                                          onClick={() => handleAprovarF04(c.id_apontada)}
                                          className="text-[10px] font-semibold px-2 py-1 rounded border border-[color-mix(in_srgb,var(--success)_40%,transparent)] bg-[color-mix(in_srgb,var(--success)_10%,transparent)] text-[var(--success)] hover:bg-[color-mix(in_srgb,var(--success)_20%,transparent)] transition-colors w-full whitespace-nowrap"
                                        >
                                          ✓ Aprovar apontamento
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDesaprovarF04(c.id_apontada)}
                                          className="text-[10px] font-semibold px-2 py-1 rounded border border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] transition-colors w-full whitespace-nowrap"
                                        >
                                          ✗ Desaprovar apontamento
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Bloco — Verificar F05 (quebra de continuidade) */}
              {(() => {
                const totalF05 = data.filter(d => d.flagF05 === 1 && d.id).length;
                if (totalF05 === 0) return null;
                return (
                  <div className="rounded-lg border-2 border-[color-mix(in_srgb,var(--danger)_30%,transparent)] bg-[color-mix(in_srgb,var(--danger)_5%,transparent)] p-3">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[var(--danger)] font-bold">🔗 Quebra de continuidade (F05)</span>
                        <span className="opacity-60">
                          {totalF05} fatura{totalF05 > 1 ? 's' : ''} com flag de quebra
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleVerificarF05}
                        disabled={verificandoF05}
                        className="text-[11px] font-semibold px-3 py-1.5 rounded border border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] transition-colors disabled:opacity-70 flex items-center gap-2"
                      >
                        {verificandoF05 ? (
                          <>
                            <span className="inline-block animate-spin">⏳</span>
                            <span>Verificando…</span>
                            <span className="font-mono tabular-nums opacity-80">{tempoF05.toFixed(1)}s</span>
                          </>
                        ) : (
                          '🔍 Verificar F05'
                        )}
                      </button>
                    </div>

                    {erroF05 && (
                      <div className="mt-2 text-xs text-[var(--danger)]">{erroF05}</div>
                    )}

                    {resultadoF05 && Array.isArray(resultadoF05.comparacoes) && resultadoF05.comparacoes.length > 0 && (
                      <div className="mt-3 rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] overflow-hidden">
                        <table className="w-full text-xs">
                          <thead className="bg-[var(--cpv2-surface)]">
                            <tr>
                              <th className="px-3 py-2 text-left">Mês anterior</th>
                              <th className="px-3 py-2 text-right">Leitura final</th>
                              <th className="px-2 py-2 text-center opacity-40">→</th>
                              <th className="px-3 py-2 text-left">Mês atual (F05)</th>
                              <th className="px-3 py-2 text-right">Leitura inicial</th>
                              <th className="px-3 py-2 text-right">Δ</th>
                              <th className="px-3 py-2 text-left">Veredicto</th>
                            </tr>
                          </thead>
                          <tbody>
                            {resultadoF05.comparacoes.map((c, i) => {
                              const pill = {
                                falso_positivo: { bg: 'var(--success)', label: '✗ Falso positivo' },
                                quebra_real:    { bg: 'var(--danger)', label: '⚠ Quebra real' },
                                sem_dados:      { bg: 'color-mix(in srgb, var(--fg) 45%, var(--card))', label: '? Sem dados' },
                                sem_anterior:   { bg: 'var(--warning)', label: '⚠ Sem anterior' },
                              }[c.veredicto] || { bg: 'color-mix(in srgb, var(--fg) 45%, var(--card))', label: c.veredicto };
                              const fmtNum = (n) => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
                              return (
                                <tr key={i} className="border-t border-[var(--cpv2-border)]">
                                  <td className="px-3 py-2 font-mono">{c.mes_anterior || <span className="opacity-30">—</span>}</td>
                                  <td className="px-3 py-2 text-right font-mono">
                                    {c.leitura_atual_anterior > 0 ? fmtNum(c.leitura_atual_anterior) : <span className="opacity-30">—</span>}
                                  </td>
                                  <td className="px-2 py-2 text-center opacity-40">→</td>
                                  <td className="px-3 py-2 font-mono">{c.mes_apontada || '—'}</td>
                                  <td className="px-3 py-2 text-right font-mono">
                                    {c.leitura_anterior_atual > 0 ? fmtNum(c.leitura_anterior_atual) : <span className="opacity-30">—</span>}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono">
                                    {Math.abs(c.diferenca || 0) > 0 ? (
                                      <span className={c.veredicto === 'quebra_real' ? 'text-[var(--danger)] font-semibold' : ''}>
                                        {c.diferenca > 0 ? '+' : ''}{fmtNum(c.diferenca)}
                                      </span>
                                    ) : <span className="opacity-30">—</span>}
                                  </td>
                                  <td className="px-3 py-2">
                                    <div className="flex flex-col gap-1">
                                      <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold text-white whitespace-nowrap w-fit"
                                            style={{ background: pill.bg }}>
                                        {pill.label}
                                      </span>
                                      <span className="text-[10px] opacity-60">{c.motivo}</span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              {(() => {
                // Pré-computa quais linhas têm desvio (alguma flag F01-F05).
                // O array original `data` continua íntegro pra alimentar o gráfico
                // e a comparação medAnt; só o tbody usa `dataExibir` filtrada.
                const dataExibir = somenteComDesvio
                  ? data.filter((d) => obterFlagsExibicao(d).flags.size > 0)
                  : data;
                return (
              <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)]">
                <div className="text-[11px] opacity-60 px-3 py-2 border-b border-[var(--cpv2-border)] flex items-center gap-3 flex-wrap">
                  <span>
                    {somenteComDesvio ? 'FATURAS COM APONTAMENTO' : 'TODAS AS FATURAS'} · {dataExibir.length}
                    {somenteComDesvio && data.length !== dataExibir.length && (
                      <span className="opacity-50 ml-1">de {data.length}</span>
                    )}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[10px] cursor-pointer select-none ml-3">
                    <input
                      type="checkbox"
                      checked={somenteComDesvio}
                      onChange={(e) => setSomenteComDesvio(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>Só com apontamento (F01–F05)</span>
                  </label>
                  <span className="ml-auto flex items-center gap-3 text-[10px] opacity-80">
                    <span>🔄 F04 troca medidor</span>
                    <span>🔗 F05 quebra continuidade</span>
                  </span>
                </div>
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[var(--cpv2-surface-2)] sticky top-0">
                      <tr>
                        <th className="px-3 py-2 text-left">Mês</th>
                        <th className="px-3 py-2 text-right">Valor R$</th>
                        <th className="px-3 py-2 text-right">kWh Total</th>
                        <th className="px-3 py-2 text-left">Medidor</th>
                        <th className="px-3 py-2 text-center">Flags</th>
                        <th className="px-3 py-2 text-right" title="Diferença entre o consumo e a média da UC, multiplicada pela tarifa R$/kWh efetiva da fatura. Calculado apenas para meses com F02 confirmado.">
                          💰 Ressarc. estim.
                        </th>
                        <th className="px-3 py-2 text-center">PDF</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dataExibir.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-3 py-8 text-center text-xs opacity-50">
                            Nenhuma fatura com apontamento de desvio nesta UC.
                          </td>
                        </tr>
                      ) : null}
                      {dataExibir.map((d) => {
                        // medAnt usa a posição na lista original (cronológica completa)
                        // pra detectar troca de medidor real, mesmo quando filtramos.
                        const idxOrig = data.indexOf(d);
                        const medAnt = idxOrig > 0 ? data[idxOrig - 1].medidor : '';
                        const trocou = d.medidor && medAnt && d.medidor !== medAnt;
                        // Prioriza decisão IA (fichas_confirmadas) sobre motor SQL.
                        // Quando IA refuta o motor (ex: F01 do motor → F03 da IA), exibimos F03.
                        const { flags: flagSet, fonte: flagsFonte } = obterFlagsExibicao(d);
                        const flags = [];
                        // F01 não é renderizado por decisão de UX — ver obterFlagsExibicao
                        if (flagSet.has('F02')) flags.push('📈 F02');
                        if (flagSet.has('F03')) flags.push('⚠️ F03');
                        if (flagSet.has('F04')) flags.push(d.f04Aprovado === 'true' ? '✅ F04' : '🔄 F04');
                        if (flagSet.has('F05')) flags.push('🔗 F05');
                        // Linha DOURADA = VERDADEIRO (apontamento real). Linha AZUL = dentro da resolução (regra 3 meses).
                        // Laranja aposentado: só faria sentido p/ "parcelamento não cumprido", e não há mais nenhum (reqs removidas).
                        const _obsAud = String(d.observacaoAuditado || '');
                        const isVerdadeiroAud = /VERDADEIRO/i.test(_obsAud);
                        const isLaranjaAud = false;
                        const isAzulAud = !isVerdadeiroAud && !isLaranjaAud && /(DENTRO DA RESOLU|SEM M[ÉE]DIA)/i.test(_obsAud);
                        return (
                          <tr key={`${d.id || 'h'}-${d.mes}`} className={`border-t border-[var(--cpv2-border)] hover:bg-[var(--cpv2-surface-2)] ${isVerdadeiroAud ? 'aud-linha-ouro' : isLaranjaAud ? 'aud-linha-laranja' : isAzulAud ? 'aud-linha-azul' : ''}`}>
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {isVerdadeiroAud && (
                                <span title="VERDADEIRO — apontamento real conferido no PDF" style={{ color: '#b8860b' }}>★ </span>
                              )}
                              {isLaranjaAud && (
                                <span title="Candidato / rejeitado — mérito a confirmar pela analista" style={{ color: '#a2470a' }}>◆ </span>
                              )}
                              {d.mesLabel || d.mes}
                              {d.fonte === 'historico' && (
                                <span className="ml-1 text-[9px] opacity-50 italic">(hist)</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">{d.valor > 0 ? fmtCurrency(d.valor) : '—'}</td>
                            <td className="px-3 py-2 text-right font-mono">
                              {d.kwhTotal > 0 ? d.kwhTotal.toLocaleString('pt-BR', {maximumFractionDigits: 0}) : '—'}
                            </td>
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {d.medidor || <span className="opacity-30">—</span>}
                              {trocou && (
                                <span className="ml-1 text-[10px] text-[#7c6f9c]" title={`anterior: ${medAnt}`}>
                                  ←{medAnt}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              {flags.length === 0
                                ? <span className="opacity-30">—</span>
                                : (
                                  <span
                                    className="font-mono text-[10px]"
                                    title={flagsFonte === 'ia' ? 'Decisão final da IA (refuta motor SQL quando aplicável)' : 'Motor SQL'}
                                  >
                                    {flags.join(' · ')}
                                    {flagsFonte === 'ia' && <span className="ml-1 opacity-60">·IA</span>}
                                  </span>
                                )
                              }
                              {flagSet.has('F02') && d.classificacaoHist && (() => {
                                const cfg = {
                                  ELEVADO_REAL:        { t: 'elevado real', bg: 'color-mix(in srgb, var(--danger) 18%, transparent)', fg: 'var(--danger)' },
                                  DENTRO_DO_HISTORICO: { t: 'no histórico',  bg: 'color-mix(in srgb, var(--success) 18%, transparent)', fg: 'var(--success)' },
                                  SAZONAL:             { t: 'sazonal',       bg: 'color-mix(in srgb, var(--warning) 18%, transparent)', fg: 'var(--warning)' },
                                }[d.classificacaoHist];
                                return cfg ? (
                                  <span className="ml-1 px-1 rounded text-[9px] font-semibold whitespace-nowrap"
                                    style={{ backgroundColor: cfg.bg, color: cfg.fg }}
                                    title="Classificação por histórico/sazonalidade (advisory — não remove o apontamento)">
                                    {cfg.t}
                                  </span>
                                ) : null;
                              })()}
                              {/* observação do analista movida p/ dentro do modal (render morto) */}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {d.ressarcimentoEst > 0 ? (
                                <span
                                  className="text-[var(--success)] font-semibold"
                                  title={d.tarifaKwh > 0 ? `tarifa efetiva: ${fmtCurrency(d.tarifaKwh)}/kWh` : ''}
                                >
                                  {fmtCurrency(d.ressarcimentoEst)}
                                </span>
                              ) : (
                                <span className="opacity-30">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              {d.link
                                ? <a href={d.link} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">abrir</a>
                                : <span className="opacity-30">—</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
