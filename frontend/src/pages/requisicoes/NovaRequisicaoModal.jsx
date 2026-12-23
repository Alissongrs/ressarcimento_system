// src/pages/requisicoes/NovaRequisicaoModal.jsx
// Requisição ainda na coluna Nova: dados, faturas, comentário e decisão.
import { Paperclip, Pencil } from 'lucide-react';
import { formatCurrencyBR, formatDateTimeBR, formatHistoryComentarioLines, formatMesRef, isProcessoCriadoHistory, toSentenceCase } from './processoHelpers.js';

export default function NovaRequisicaoModal({
  closeReqDrawer,
  openReqInfoEdit,
  reqUc,
  reqCliente,
  reqConc,
  reqIrregularidade,
  reqSubIrregularidade,
  reqValor,
  reqCriado,
  reqCriadoPor,
  reqCriadoPorEmail,
  reqPeriodo,
  reqCounts,
  reqLink,
  reqDescricao,
  reqFaturas,
  reqInfoDraft,
  setReqInfoDraft,
  saveReqClassificacao,
  reqTiposIrregularidade,
  reqSubtiposIrregularidade,
  reqComentario,
  setReqComentario,
  reqAnexoUploading,
  reqAnexoInputRef,
  openReqAnexos,
  handleReqComment,
  handleReqAnexar,
  reqHistoricoLoading,
  reqHistoryGroups,
  reqSaving,
  handleUpdateRequisicao,
  reqDetails,
  selectedReqId,
}) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" onClick={closeReqDrawer}>
    <div className="absolute inset-0 bg-black/50" />
    <div
      className="relative w-full max-w-6xl bg-[var(--panel-processos)] border panel-border rounded-lg shadow-xl p-5"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 pb-3 border-b panel-border">
        <div className="text-lg font-bold">Nova Requisição</div>
        <button type="button" className="btn-outline" onClick={closeReqDrawer}>
          Fechar
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 lg:grid-cols-[1.2fr_0.8fr] gap-4">
        <div className="space-y-3">
          <div className="sap-card border panel-border p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-xs font-semibold">Informações</div>
              <button
                type="button"
                onClick={openReqInfoEdit}
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border border-[var(--panel-border)] bg-[var(--panel)] hover:bg-[var(--hover)] transition-colors"
              >
                <Pencil size={10} />
                Alterar dados
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1 text-xs">
              <div><b>UC:</b> {reqUc || '-'}</div>
              <div><b>Cliente:</b> {reqCliente || '-'}</div>
              <div><b>Concessionária:</b> {reqConc || '-'}</div>
              <div><b>Irregularidade / Subirregularidade:</b> {toSentenceCase(reqIrregularidade) || '-'} {reqSubIrregularidade ? `/ ${reqSubIrregularidade}` : ''}</div>
              <div><b>Valor estimado:</b> {formatCurrencyBR(reqValor)}</div>
              <div><b>Criado em:</b> {formatDateTimeBR(reqCriado)}</div>
              <div>
                <b>Criado por:</b>{' '}
                {reqCriadoPor
                  ? <span title={reqCriadoPorEmail || ''}>{reqCriadoPor}</span>
                  : '-'}
              </div>
              <div><b>Período:</b> {reqPeriodo || reqCounts.periodo || '-'}</div>
              <div><b>Fatura:</b> {reqLink || '-'}</div>
              <div><b>Anexos:</b> {reqCounts.anexos ?? 0}</div>
              <div><b>Faturas:</b> {reqCounts.faturas ?? 0} {reqCounts.periodo ? `(${reqCounts.periodo})` : ''}</div>
              <div>
                <b>Descrição:</b>
                <div style={{ whiteSpace: 'pre-wrap', maxHeight: '8.4em', lineHeight: '1.4em', overflowY: 'auto' }}
                  className="mt-0.5 text-[11px] opacity-75 border border-[var(--border)] rounded px-1.5 py-0.5 bg-[var(--bg)]">
                  {reqDescricao || '-'}
                </div>
              </div>
            </div>
            {Array.isArray(reqFaturas) && reqFaturas.length > 0 && (
              <div className="mt-2">
                <div className="text-[11px] uppercase font-semibold mb-1">Links de faturas</div>
                <div className="space-y-1 text-[11px]">
                  {reqFaturas.map((f, idx) => {
                    const link = String(f?.link || f?.Link || '').trim();
                    const mes = formatMesRef(f?.mes_ref || f?.MesRef || '');
                    if (!link) return null;
                    return (
                      <div key={`req-fat-modal-${idx}`} className="flex items-center gap-1">
                        {mes && <span className="font-medium">{mes}</span>}
                        {mes && <span className="opacity-40">—</span>}
                        <a className="text-[var(--accent)] underline" href={link} target="_blank" rel="noreferrer">
                          Link
                        </a>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="sap-card border panel-border p-3">
            <div className="text-[11px] uppercase font-semibold mb-2">Classificação</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                className="input-themed w-full"
                value={reqInfoDraft.id_tipo_irregularidade}
                onChange={(e) => {
                  const v = e.target.value;
                  setReqInfoDraft((prev) => ({
                    ...prev,
                    id_tipo_irregularidade: v,
                    id_subtipo_irregularidade: '',
                  }));
                  saveReqClassificacao(v, '');
                }}
              >
                <option value="">Irregularidade</option>
                {reqTiposIrregularidade.map((t, idx) => {
                  const id = t?.id ?? t?.ID ?? t?.id_tipo ?? '';
                  const nome = t?.nome ?? t?.descricao ?? t?.name ?? '';
                  return (
                    <option key={`tipo-modal-${id}-${idx}`} value={id}>
                      {nome || `Tipo ${id}`}
                    </option>
                  );
                })}
              </select>
              <select
                className="input-themed w-full"
                value={reqInfoDraft.id_subtipo_irregularidade}
                onChange={(e) => {
                  const v = e.target.value;
                  setReqInfoDraft((prev) => ({ ...prev, id_subtipo_irregularidade: v }));
                  saveReqClassificacao(reqInfoDraft.id_tipo_irregularidade, v);
                }}
                disabled={!reqInfoDraft.id_tipo_irregularidade}
              >
                <option value="">Subirregularidade</option>
                {reqSubtiposIrregularidade.map((s, idx) => {
                  const id = s?.id ?? s?.ID ?? s?.id_subtipo ?? '';
                  const nome = s?.nome ?? s?.descricao ?? s?.name ?? '';
                  return (
                    <option key={`subtipo-modal-${id}-${idx}`} value={id}>
                      {nome || `Subtipo ${id}`}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="mt-1 text-[10px] opacity-60">Salva automaticamente ao selecionar.</div>
          </div>

          <div className="sap-card border panel-border p-3">
            <div className="text-xs font-semibold mb-2">Comentário</div>
            <textarea
              rows={3}
              value={reqComentario}
              onChange={(e) => setReqComentario(e.target.value)}
              placeholder="Comentário para o histórico"
              className="w-full p-2 rounded border border-[var(--panel-border)] bg-[var(--panel)] text-[var(--fg)] text-xs mb-2"
            />
            <div className="flex items-center justify-between">
              <button
                type="button"
                className="btn-press px-2 py-1.5 rounded border border-[var(--panel-border)] bg-[var(--panel)] hover:opacity-90"
                disabled={reqAnexoUploading}
                onClick={() => reqAnexoInputRef.current?.click()}
                title="Anexar"
              >
                <Paperclip size={14} />
              </button>
              <button
                type="button"
                className="btn-press text-[10px] px-2 py-1 rounded border border-[var(--panel-border)] bg-[var(--panel)] hover:opacity-90"
                onClick={openReqAnexos}
              >
                Ver anexos
              </button>
              <button
                type="button"
                className="btn-press text-[10px] px-2 py-1 rounded border border-[var(--panel-border)] bg-[var(--panel)] hover:opacity-90"
                onClick={handleReqComment}
              >
                Comentar
              </button>
            </div>
            <input
              ref={reqAnexoInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleReqAnexar(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="sap-card border panel-border p-3">
            <div className="text-xs font-semibold mb-2">Histórico</div>
            <div className="mt-2 space-y-2 text-xs max-h-[50vh] overflow-auto">
              {reqHistoricoLoading ? (
                <div className="opacity-70">Carregando histórico...</div>
              ) : reqHistoryGroups.length === 0 ? (
                <div className="opacity-70">Nenhum histórico.</div>
              ) : (
                reqHistoryGroups.map((group, gidx) => {
                  const items = (group.items || []).filter((h) => !isProcessoCriadoHistory(h));
                  if (!items.length) return null;
                  return (
                    <div
                      key={`req-modal-h-${gidx}`}
                      className="rounded-xl border panel-border bg-[var(--panel)]/30 p-2"
                    >
                      <div className="text-[11px] uppercase font-semibold mb-2">
                        <b>Etapa:</b> {group.etapa}
                      </div>
                      <div className="space-y-2">
                        {items.map((h, idx) => {
                          const sub = h?.sub_etapa || h?.sub_etapa_nova || '';
                          const comentario = h?.comentario || h?.descricao || '';
                          const data = h?.data_movimentacao || h?.quando || h?.data || '';
                          const usuarioNome =
                            h?.usuario_nome || h?.nome_usuario || h?.user_name || h?.userName || '';
                          const lines = formatHistoryComentarioLines(comentario);
                          return (
                            <div key={`req-modal-h-item-${gidx}-${idx}`} className="text-xs space-y-1">
                              <div>
                                {formatDateTimeBR(data)} - <b>Sub-etapa</b> {sub || '-'}
                              </div>
                              {lines.length > 0 ? (
                                <div className="space-y-1">
                                  {lines.map((l, li) => (
                                    <div key={`req-modal-h-line-${gidx}-${idx}-${li}`}>{l}</div>
                                  ))}
                                </div>
                              ) : (
                                <div>{comentario || '-'}</div>
                              )}
                              <div>
                                <b>Por:</b> {usuarioNome || 'Sistema'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="sap-card border panel-border p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                className="btn-press req-btn-analise px-3 py-1.5 rounded-md border"
                disabled={reqSaving}
                onClick={() => handleUpdateRequisicao(reqDetails || selectedReqId, 'Em Análise', reqComentario)}
              >
                Em análise
              </button>
              <button
                type="button"
                className="btn-press req-btn-aprovar px-3 py-1.5 rounded-md border"
                disabled={reqSaving}
                onClick={() => handleUpdateRequisicao(reqDetails || selectedReqId, 'Aprovado', reqComentario)}
              >
                Aprovar
              </button>
              <button
                type="button"
                className="btn-press req-btn-rejeitar px-3 py-1.5 rounded-md border"
                disabled={reqSaving}
                onClick={() => handleUpdateRequisicao(reqDetails || selectedReqId, 'Rejeitado', reqComentario)}
              >
                Rejeitar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  );
}
