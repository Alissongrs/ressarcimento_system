// src/pages/analiseDesvio/AnaliseIAModal.jsx
import { useEffect, useState, useCallback } from 'react';
import { avisarErro } from '../../lib/avisarErro.js';
import apiClient from '../../services/apiClient';
import { getDecisao, parseAnalises, fmtDateTime } from './comum.js';
import { StatusBadge, FichasBadge, PassibilidadeBadge } from './Badges.jsx';
import { DetalhesV19 } from './DetalhesV19.jsx';

/* ────────────────────────────────────────────────────────────────────────────
   Modal Análise IA — mostra resultado salvo + reprocessar
   ──────────────────────────────────────────────────────────────────────────── */

export function AnaliseIAModal({ row: rowProp, onClose, onReprocessed }) {
  const [reprocessing, setReprocessing] = useState(false);
  const [progresso, setProgresso] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  // ⭐ Estado interno: row atualiza após reanálise (sem precisar fechar modal)
  const [row, setRow] = useState(rowProp);
  useEffect(() => { setRow(rowProp); }, [rowProp]);

  const decisao = getDecisao(row);
  const analise = parseAnalises(row?.resultado_analises);
  const triagem = analise?.triagem_confirmar;
  const apontamentos = analise?.ia_4_1_apontamentos;

  // Recarrega dados frescos da API (após reanálise/processar-v2)
  // Usa ?id= para buscar 1 fatura específica (ignora filtros de empresa/status/etc)
  const recarregarRow = useCallback(async () => {
    if (!row?.id) return;
    try {
      const res = await apiClient.get('/api/v1/faturas/fde-analise', {
        params: { id: row.id, limit: 1 },
      });
      const arr = Array.isArray(res.data) ? res.data : (res.data?.rows ?? []);
      const atual = arr[0]; // ?id= retorna no máximo 1
      if (atual) setRow(atual);
    } catch (e) { avisarErro('Não consegui atualizar a fatura: a tela mostra os dados anteriores.', e); }
  }, [row?.id]);

  // A lista vem ENXUTA (sem o detalhe pesado, p/ carregar rápido). Ao abrir o modal,
  // rebusca a fatura por ?id= (payload completo) p/ o DetalhesV19 mostrar tudo.
  useEffect(() => { recarregarRow(); }, [recarregarRow]);

  const handleReprocessar = useCallback(async () => {
    setReprocessing(true); setError(''); setSuccess(''); setProgresso('');
    try {
      // PASSO 1 — Reanálise gpt-5.4 com PDF anexado (atualiza fichas_apontadas)
      setProgresso('1/2 — Rodando gpt-5.4 com PDF...');
      const res = await apiClient.post(`/api/v1/faturas/${row.id}/reanalise-fde`);
      const ok = res?.data?.decisao?.decisao_final;
      const pdfAnex = res?.data?.pdf_anexado ? ' (PDF anexado)' : '';

      // PASSO 2 — pdf_pipeline_v2: popula as 34 colunas v19 (parcela_art323_*, etc)
      setProgresso(`2/2 — ${ok}${pdfAnex}. Populando colunas v19 com gpt-4.1-mini...`);
      try {
        const v2 = await apiClient.post(`/api/v1/faturas/${row.id}/processar-v2`);
        const score = v2?.data?.score_confianca;
        const passib = v2?.data?.status_passibilidade;
        setSuccess(
          `✅ Reanálise concluída: ${ok}${pdfAnex} | ` +
          `Score v19: ${score ?? '—'}/100 | Passibilidade: ${passib ?? '—'}. Atualizando modal...`
        );
      } catch (eV2) {
        // Falha no v2 não quebra a reanálise principal — só avisa
        setSuccess(`✅ Reanálise concluída: ${ok}${pdfAnex}. ⚠️ v19 não populado (${eV2?.response?.data?.error || 'erro Python'}).`);
      }

      // PASSO 3 — Recarrega dados frescos (atualiza tabelas e seções do modal)
      await recarregarRow();
      setProgresso('');
      onReprocessed?.(row.id);
    } catch (e) {
      setError(e?.response?.data?.error || 'Falha ao reanalisar.');
      setProgresso('');
    } finally {
      setReprocessing(false);
    }
  }, [row?.id, onReprocessed, recarregarRow]);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-3xl bg-[var(--cpv2-surface-2)] rounded-xl shadow-2xl flex flex-col border border-[var(--cpv2-border)]"
        style={{ maxHeight: '92vh' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 rounded-t-xl"
          style={{ background: 'var(--gradient-primary)' }}>
          <div>
            <div className="text-white font-bold text-sm">Análise da IA</div>
            <div className="text-white/50 text-xs font-mono mt-0.5">UC {row.UC} · ID {row.id}</div>
          </div>
          <button onClick={onClose} className="text-white/60 hover:text-white text-xl leading-none px-2">×</button>
        </div>

        <div className="flex-1 overflow-auto px-5 py-4 space-y-4">
          {!analise && (
            <div className="rounded-lg border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] p-4 text-sm">
              Nenhuma análise IA disponível. Clique em <strong>Analisar com IA</strong> para iniciar.
            </div>
          )}

          {decisao && (
            <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-[11px] opacity-60">DECISÃO FINAL · gpt-5.4</div>
                <StatusBadge status={decisao.decisao_final} />
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <div className="text-[10px] opacity-60">Confiança</div>
                  <div className="font-bold text-[var(--accent)]">{decisao.confianca_final ?? 0}%</div>
                </div>
                <div>
                  <div className="text-[10px] opacity-60">Ressarcimento</div>
                  <div className="font-bold text-[var(--success)]">{decisao.percentual_ressarcimento ?? 0}%</div>
                </div>
                <div>
                  <div className="text-[10px] opacity-60">Ficha principal</div>
                  <div className="font-bold">{decisao.ficha_principal || '—'}</div>
                </div>
              </div>
              {decisao.fichas_confirmadas?.length > 0 && (
                <div>
                  <div className="text-[10px] opacity-60 mb-1">Fichas confirmadas</div>
                  <FichasBadge fichas={decisao.fichas_confirmadas} />
                </div>
              )}
              {decisao.justificativa && (
                <div>
                  <div className="text-[10px] opacity-60 mb-1">Justificativa</div>
                  <div className="text-xs whitespace-pre-wrap leading-relaxed">{decisao.justificativa}</div>
                </div>
              )}
              {decisao.recomendacao && (
                <div>
                  <div className="text-[10px] opacity-60 mb-1">Recomendação</div>
                  <div className="text-xs whitespace-pre-wrap leading-relaxed">{decisao.recomendacao}</div>
                </div>
              )}
            </div>
          )}

          {triagem && (
            <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-4 space-y-2">
              <div className="text-[11px] opacity-60">TRIAGEM · gpt-4.1-mini</div>
              {triagem.fichas_confirmadas?.length > 0 && (
                <div>
                  <div className="text-[10px] opacity-60 mb-1">Fichas que a triagem confirmou</div>
                  <FichasBadge fichas={triagem.fichas_confirmadas} />
                </div>
              )}
              {apontamentos?.analise && (
                <div>
                  <div className="text-[10px] opacity-60 mb-1">Análise inicial</div>
                  <div className="text-xs whitespace-pre-wrap leading-relaxed opacity-80">{apontamentos.analise}</div>
                </div>
              )}
            </div>
          )}

          {/* ⭐ v19 — Detalhes completos extraídos pelo pdf_pipeline_v2 */}
          <DetalhesV19 row={row} />

          {/* ⭐ v19 — Histórico de reanálises (audit trail) */}
          <HistoricoReanalises faturaId={row.id} chave={row?.resultado_em} />

          {progresso && (
            <div className="text-sm text-[var(--accent)] flex items-center gap-2">
              <span className="inline-block w-3 h-3 border-2 border-[var(--accent)] border-t-transparent rounded-full animate-spin"/>
              {progresso}
            </div>
          )}
          {error &&<div className="text-sm text-[var(--danger)]">{error}</div>}
          {success && <div className="text-sm text-[var(--success)]">{success}</div>}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--cpv2-border)]">
          <button onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg border border-[var(--cpv2-border)] hover:bg-[var(--cpv2-surface)]">
            Fechar
          </button>
          <button onClick={handleReprocessar} disabled={reprocessing}
            className="px-4 py-2 text-sm rounded-lg text-white font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}>
            {reprocessing ? 'Reprocessando...' : 'Reanalisar com IA'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   ⭐ v19 — HistoricoReanalises: timeline de reanálises da fatura
   ──────────────────────────────────────────────────────────────────────────── */

export function HistoricoReanalises({ faturaId, chave }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandido, setExpandido] = useState(null);

  useEffect(() => {
    if (!faturaId) return;
    let cancel = false;
    setLoading(true);
    apiClient.get(`/api/v1/faturas/${faturaId}/reanalises`)
      .then(res => {
        if (cancel) return;
        const arr = Array.isArray(res.data) ? res.data : [];
        setItems(arr);
      })
      .catch(() => { if (!cancel) setItems([]); })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
  }, [faturaId, chave]);

  if (loading) {
    return (
      <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-3 text-[10px] opacity-60">
        Carregando histórico de reanálises...
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-3 text-[10px] opacity-50">
        📜 Nenhuma reanálise registrada ainda. Cada vez que você clicar em "Reanalisar com IA",
        a decisão será preservada aqui (audit trail).
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-3 space-y-2">
      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-70 flex items-center gap-2">
        📜 Histórico de reanálises ({items.length})
        <span className="text-[9px] opacity-50 font-normal">— mais recente primeiro</span>
      </div>

      <div className="space-y-1.5">
        {items.map((r, idx) => {
          const isOpen = expandido === r.id;
          let fichas = [];
          try {
            if (typeof r.fichas_confirmadas === 'string' && r.fichas_confirmadas.startsWith('[')) {
              fichas = JSON.parse(r.fichas_confirmadas);
            } else if (Array.isArray(r.fichas_confirmadas)) {
              fichas = r.fichas_confirmadas;
            }
          } catch { fichas = []; }

          return (
            <div
              key={r.id}
              className={`rounded border ${idx === 0 ? 'border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,transparent)]' : 'border-[var(--cpv2-border)] bg-[var(--cpv2-surface)]'}`}
            >
              <button
                onClick={() => setExpandido(isOpen ? null : r.id)}
                className="w-full px-3 py-2 text-left flex items-center justify-between gap-3 hover:bg-[var(--cpv2-surface-2)]"
              >
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="opacity-50 font-mono">{idx === 0 ? '🟢 atual' : `#${items.length - idx}`}</span>
                  <StatusBadge status={r.decisao_final}/>
                  <FichasBadge fichas={fichas}/>
                  {r.v19_status_passibilidade && (
                    <PassibilidadeBadge status={r.v19_status_passibilidade}/>
                  )}
                  <span className="text-[10px] opacity-60">
                    confiança {r.confianca_final ?? '—'}%
                  </span>
                  <span className="text-[10px] opacity-60">
                    {r.percentual_ressarcimento != null ? `ressarc. ${r.percentual_ressarcimento}%` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[10px] opacity-60">
                  {r.modelo && <span className="font-mono">{r.modelo}</span>}
                  {r.pdf_anexado === 1 && <span title="PDF anexado">📄</span>}
                  <span>{r.criado_em ? fmtDateTime(r.criado_em) : '—'}</span>
                  <span className="opacity-40">{isOpen ? '▲' : '▼'}</span>
                </div>
              </button>

              {isOpen && (
                <div className="px-3 py-2 border-t border-[var(--cpv2-border)] text-[11px] space-y-2">
                  {r.usuario_nome && (
                    <div className="opacity-60">
                      👤 Disparada por: <b>{r.usuario_nome}</b>
                    </div>
                  )}
                  {r.v19_parcela_alerta && (
                    <div className="font-mono text-[10px] opacity-80">
                      v19 → alerta: <b>{r.v19_parcela_alerta}</b>
                      {r.v19_total_estimado && <> · dívida estimada: <b>R$ {Number(r.v19_total_estimado).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</b></>}
                      {r.v19_score_confianca != null && <> · score: <b>{r.v19_score_confianca}/100</b></>}
                    </div>
                  )}
                  {r.justificativa && (
                    <div>
                      <div className="text-[9px] uppercase opacity-60 mb-0.5">Justificativa</div>
                      <div className="whitespace-pre-wrap opacity-90 leading-relaxed">{r.justificativa}</div>
                    </div>
                  )}
                  {r.recomendacao && (
                    <div>
                      <div className="text-[9px] uppercase opacity-60 mb-0.5">Recomendação</div>
                      <div className="whitespace-pre-wrap opacity-90 leading-relaxed">{r.recomendacao}</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
