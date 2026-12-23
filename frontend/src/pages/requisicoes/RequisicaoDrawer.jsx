// src/pages/requisicoes/RequisicaoDrawer.jsx
// Painel lateral da requisição fora da coluna Nova.
import { Mail, Paperclip, Pencil } from 'lucide-react';
import { pickFirst } from './util.js';
import { formatCurrencyBR, formatDateTimeBR, formatMesRef, toSentenceCase } from './processoHelpers.js';
import { CanaisSelector } from './ProcessoDadosView.jsx';
import AnexosModal from './AnexosModal.jsx';

export default function RequisicaoDrawer({
  closeReqDrawer,
  reqHistoricoOpen,
  setReqEmailModalOpen,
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
  reqFaturas,
  reqDescricao,
  reqInfoHistoryItems,
  isPreDecisao,
  reqComentario,
  setReqComentario,
  reqAnexoUploading,
  reqAnexoInputRef,
  openReqAnexos,
  handleReqAnexar,
  reqCanais,
  toggleReqCanal,
  reqSaving,
  handleUpdateRequisicao,
  reqDetails,
  selectedReqId,
  handleReqComment,
  setReqEmailOpen,
  setReqEmailMinimized,
  handleReqCriarProcesso,
  setReqHistoricoOpen,
  reqHistoricoLoading,
  reqHistoryGroups,
  handleReqDeleteHistorico,
  reqEmailOpen,
  reqEmailMinimized,
  reqAnexosOpen,
  setReqAnexosOpen,
  reqAnexosList,
}) {
  return (
    <div className="fixed inset-0 z-[70]" onClick={closeReqDrawer}>
    <div className="absolute inset-0 bg-black/40" />
    <div
      className="absolute right-0 top-0 h-full w-full max-w-7xl bg-[var(--bg)] border-l border-[var(--border)] shadow-xl overflow-y-auto"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between gap-2">
        <div className="text-sm font-semibold">Triagem de Requisição</div>
        <button
          type="button"
          onClick={closeReqDrawer}
          className="px-2 py-1 rounded border border-[var(--border)] hover:bg-[var(--hover)]"
        >
          Fechar
        </button>
      </div>

      <div className={`p-4 ${reqHistoricoOpen ? 'grid grid-cols-1 lg:grid-cols-[1fr_12px_1.4fr] gap-0' : 'space-y-4'}`}>
        <div className={reqHistoricoOpen ? 'h-full overflow-auto pr-4 space-y-4' : 'space-y-4'}>
        {(
        <div className="sap-card border panel-border p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-xs font-semibold">Informações</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReqEmailModalOpen(true)}
                className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg border font-semibold transition-colors"
                style={{ borderColor: 'var(--accent)', color: 'var(--accent-2)', backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)' }}
                title="Gerar rascunho de email com IA baseado nesta requisição"
              >
                <Mail size={12} />
                Gerar Email com IA
              </button>
              <button
                type="button"
                className="text-[11px] px-2 py-0.5 rounded border border-[var(--panel-border)] bg-[var(--panel)]"
                onClick={openReqInfoEdit}
              >
                Editar
              </button>
            </div>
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
            {Array.isArray(reqFaturas) && reqFaturas.length > 0 && (
              <div className="mt-2">
                <div className="text-[11px] uppercase font-semibold mb-1">Links de faturas</div>
                <div className="space-y-1 text-[11px]">
                  {reqFaturas.map((f, idx) => {
                    const link = String(f?.link || f?.Link || '').trim();
                    const mes = formatMesRef(f?.mes_ref || f?.MesRef || '');
                    if (!link) return null;
                    return (
                      <div key={`req-fat-${idx}`} className="flex items-center gap-1">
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

          {reqInfoHistoryItems.length > 0 ? (
            <div className="mt-3">
              <div className="text-[11px] uppercase font-semibold mb-2">Atualizações da requisição</div>
              <div className="space-y-2">
                {reqInfoHistoryItems.map((item, idx) => {
                  const dt = formatDateTimeBR(
                    pickFirst(item, ['hist_data', 'data_movimentacao', 'data', 'quando'], ''),
                  );
                  const comentario = pickFirst(item, ['hist_comentario', 'comentario', 'descricao'], '-');
                  return (
                    <div key={`req-info-${idx}`} className="text-xs rounded border panel-border p-2 bg-[var(--panel)]/40">
                      <div className="opacity-70">{dt}</div>
                      <div className="mt-1">{comentario}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
        )}

        <div className="sap-card border panel-border p-3">
          <div className="text-xs font-semibold mb-2">
            {isPreDecisao ? 'Comentário' : 'Tratativa da primeira reclamação'}
          </div>
          <textarea
            rows={3}
            value={reqComentario}
            onChange={(e) => setReqComentario(e.target.value)}
            placeholder="Comentário para o histórico"
            className="w-full p-2 rounded border border-[var(--panel-border)] bg-[var(--panel)] text-[var(--fg)] text-xs mb-2"
          />

          <div className="flex items-center justify-between mb-2">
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

          {!isPreDecisao && (
            <div className="mb-3">
              <div className="text-[11px] font-semibold mb-1">Canais de comunicação</div>
              <CanaisSelector canais={reqCanais} onToggle={toggleReqCanal} />
            </div>
          )}

          {isPreDecisao ? (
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
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                className="btn-press px-3 py-1.5 rounded border border-[var(--panel-border)] bg-[var(--panel)] hover:opacity-90"
                disabled={reqSaving}
                onClick={handleReqComment}
              >
                Registrar comentário
              </button>
              <button
                type="button"
                className="btn-press req-btn-email px-3 py-1.5 rounded-md border border-[var(--panel-border)]"
                onClick={() => {
                  setReqEmailOpen(true);
                  setReqEmailMinimized(false);
                }}
              >
                Enviar e-mail
              </button>
              <button
                type="button"
                className="btn-press req-btn-ativos px-3 py-1.5 rounded-md border"
                disabled={reqSaving}
                onClick={handleReqCriarProcesso}
              >
                Criar processo
              </button>
            </div>
          )}
        </div>

        </div>
        {reqHistoricoOpen && (
          <>
            <div className="hidden lg:block h-full sap-divider" />
            <div className="h-full overflow-auto pl-4">
              <div className="sap-card border panel-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold">Histórico</div>
                  <button
                    type="button"
                    className="text-[11px] px-2 py-0.5 rounded border border-[var(--panel-border)] bg-[var(--panel)]"
                    onClick={() => setReqHistoricoOpen((prev) => !prev)}
                  >
                    Ocultar
                  </button>
                </div>

                <div className="mt-3 space-y-3 text-xs">
                  <div className="rounded-xl border panel-border bg-[var(--panel)]/30 p-2">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="text-[11px] uppercase font-semibold">Informações</div>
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
                      <div><b>Período:</b> {reqPeriodo || reqCounts.periodo || '-'}</div>
                      <div><b>Faturas:</b> {reqCounts.faturas ?? 0}
                        {Array.isArray(reqFaturas) && reqFaturas.length > 0 && (
                          <span className="ml-1">
                            {reqFaturas.map((f, idx) => {
                              const link = String(f?.link || f?.Link || '').trim();
                              const mes = formatMesRef(f?.mes_ref || f?.MesRef || '');
                              if (!link) return null;
                              return (
                                <span key={`req-fat-c-${idx}`} className="ml-2">
                                  {mes && <span className="font-medium">{mes} — </span>}
                                  <a className="text-[var(--accent)] underline" href={link} target="_blank" rel="noreferrer">Link</a>
                                </span>
                              );
                            })}
                          </span>
                        )}
                      </div>
                      <div><b>Anexos:</b> {reqCounts.anexos ?? 0}</div>
                      <div>
                <b>Descrição:</b>
                <div style={{ whiteSpace: 'pre-wrap', maxHeight: '8.4em', lineHeight: '1.4em', overflowY: 'auto' }}
                  className="mt-0.5 text-[11px] opacity-75 border border-[var(--border)] rounded px-1.5 py-0.5 bg-[var(--bg)]">
                  {reqDescricao || '-'}
                </div>
              </div>
                    </div>
                  </div>

                  {reqHistoricoLoading ? (
                    <div className="opacity-70">Carregando histórico...</div>
                  ) : reqHistoryGroups.length === 0 ? (
                    <div className="opacity-70">Nenhum histórico.</div>
                  ) : (
                    reqHistoryGroups.map((group, gidx) => (
                      <div
                        key={`req-h-group-${gidx}`}
                        className="rounded-xl border panel-border bg-[var(--panel)]/30 p-2"
                      >
                        <div className="text-[11px] uppercase font-semibold mb-2">
                          <b>Etapa:</b> {group.etapa}
                        </div>
                        <div className="space-y-2">
                          {group.items.map((h, idx) => {
                            const hid =
                              h?.id_historico ?? h?.historico_id ?? h?.hist_id ?? h?.id ?? idx;
                            const sub = h?.sub_etapa || h?.sub_etapa_nova || '';
                            const comentario = h?.comentario || h?.descricao || '';
                            const data = h?.data_movimentacao || h?.quando || h?.data || '';
                            const usuarioNome =
                              h?.usuario_nome || h?.nome_usuario || h?.user_name || h?.userName || '';
                            return (
                              <div
                                key={`req-h-${hid}-${gidx}-${idx}`}
                                className="text-xs space-y-1"
                              >
                                <div>
                                  {formatDateTimeBR(data)} - <b>Sub-etapa</b> {sub || '-'} - {comentario || '-'}
                                </div>
                                <div>
                                  <b>Por:</b> {usuarioNome || 'Sistema'}
                                </div>
                                {hid && (
                                  <button
                                    type="button"
                                    className="mt-2 text-[10px] px-2 py-0.5 rounded border border-[var(--panel-border)] bg-[var(--card)]"
                                    onClick={() => handleReqDeleteHistorico(hid)}
                                  >
                                    Excluir
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        )}

{reqEmailOpen && reqEmailMinimized && (
  <button
    type="button"
    className="fixed right-5 bottom-5 z-[85] px-3 py-2 rounded-lg border border-[var(--panel-border)] bg-[var(--panel)] shadow-lg text-xs"
    onClick={() => setReqEmailMinimized(false)}
  >
    E-mail (minimizado)
  </button>
)}

{reqAnexosOpen && (
  <AnexosModal
    setReqAnexosOpen={setReqAnexosOpen}
    reqAnexosList={reqAnexosList}
  />
)}

{reqSaving && (
  <div className="fixed inset-0 z-[100] flex items-center justify-center">
    <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" />
    <div className="relative flex items-center gap-3 rounded-lg border border-[var(--panel-border)] bg-[var(--panel)] px-4 py-3 shadow-lg">
      <div className="h-5 w-5 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
      <div className="text-sm font-medium">Processando...</div>
    </div>
  </div>
)}

        {!reqHistoricoOpen && (
          <div className="sap-card border panel-border p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold">Histórico</div>
              <button
                type="button"
                className="text-[11px] px-2 py-0.5 rounded border border-[var(--panel-border)] bg-[var(--panel)]"
                onClick={() => setReqHistoricoOpen(true)}
              >
                Histórico
              </button>
            </div>
            <div className="text-[11px] opacity-70 mt-2">
              Clique em Histórico para abrir ao lado.
            </div>
          </div>
        )}
      </div>
    </div>
  </div>
  );
}
