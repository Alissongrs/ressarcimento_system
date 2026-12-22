// src/pages/requisicoes/MoverRequisicaoModal.jsx
// Confirmação de mudança de status da requisição (e destino do processo, quando aprovada).
import { toISODateFromPt, toISODateTimeFromPt } from './util.js';

export default function MoverRequisicaoModal({
  reqMoveTarget,
  reqDestinoStatus,
  setReqDestinoStatus,
  setReqDestinoColuna,
  reqColToEtapa,
  setReqDestinoEtapa,
  setReqDestinoSub,
  reqDestinoColuna,
  reqDestinoEtapa,
  reqEtapas,
  reqDestinoSub,
  etapaSubMap,
  reqPreencherDeferimento,
  setReqPreencherDeferimento,
  reqDefData,
  setReqDefData,
  reqDefSimples,
  setReqDefSimples,
  reqDefDobro,
  setReqDefDobro,
  reqDefDataDobro,
  setReqDefDataDobro,
  reqMoveComment,
  setReqMoveComment,
  setReqMoveOpen,
  handleUpdateRequisicao,
}) {
  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/40">
    <div className="w-full max-w-md bg-[var(--panel)] text-[var(--fg)] border border-[var(--panel-border)] rounded-lg shadow-lg p-4">
      <h2 className="text-lg font-semibold mb-2">Mover requisição</h2>
      <p className="text-sm opacity-80 mb-3">Confirme a movimentação abaixo:</p>
      <div className="text-sm mb-3">
        <div><strong>ID:</strong> #{reqMoveTarget?.id ?? '-'}</div>
        <div className="mt-2">
          <label className="block text-sm font-medium mb-1">Status destino</label>
          <select
            value={reqDestinoStatus}
            onChange={(e) => setReqDestinoStatus(e.target.value)}
            className="w-full p-2 rounded-md border border-[var(--panel-border)] bg-transparent"
          >
            <option>Nova Requisição</option>
            <option>Em Análise</option>
            <option>Aprovado</option>
            <option>Rejeitado</option>
          </select>
          <div className="flex flex-wrap gap-2 mt-2">
            {['Nova Requisição', 'Em Análise', 'Aprovado', 'Rejeitado'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setReqDestinoStatus(s)}
                className={`px-2 py-1 rounded border ${reqDestinoStatus === s ? 'bg-[var(--accent)] text-[var(--fg)]' : 'border-[var(--panel-border)]'}`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3">
          <label className="block text-sm font-medium mb-1">Coluna do processo</label>
          <div className="flex flex-wrap gap-2">
            {['Ativos', 'Deferidos', 'Fluxo de Ressarcimento', 'Faturamento', 'Concluídos', 'Indeferidos'].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setReqDestinoColuna(c);
                  const e = reqColToEtapa[c];
                  if (e) setReqDestinoEtapa(e);
                  if (c === 'Ativos' && reqDestinoStatus === 'Aprovado') {
                    setReqDestinoSub('Primeira reclamação da etapa - Aguardando retorno');
                  }
                }}
                className={`px-2 py-1 rounded border ${reqDestinoColuna === c ? 'bg-[var(--accent)] text-[var(--fg)]' : 'border-[var(--panel-border)]'}`}
              >
                {c.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {reqDestinoStatus === 'Aprovado' && (
        <div className="mb-3">
          <label className="block text-sm font-medium mb-1">Etapa inicial do processo</label>
          <select
            value={reqDestinoEtapa}
            onChange={(e) => { setReqDestinoEtapa(e.target.value); setReqDestinoSub(''); }}
            className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent mb-2"
          >
            <option value="">(opcional)</option>
            {reqEtapas.map((n) => (<option key={n} value={n}>{n}</option>))}
          </select>
          <label className="block text-sm font-medium mb-1">Sub-etapa</label>
          <input
            list="dl-sub-dest-req"
            value={reqDestinoSub}
            onChange={(e) => setReqDestinoSub(e.target.value)}
            className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent"
            placeholder="(opcional)"
          />
          <datalist id="dl-sub-dest-req">
            {((etapaSubMap?.[reqDestinoEtapa || ''] || [])).map((s, i) => (<option key={i} value={s} />))}
          </datalist>
          <div className="mt-3">
            <label className="inline-flex items-center gap-2 text-sm">
              <input type="checkbox" checked={reqPreencherDeferimento} onChange={(e) => setReqPreencherDeferimento(e.target.checked)} />
              Informar deferimento agora
            </label>
          </div>
          {reqPreencherDeferimento && (
            <div className="grid grid-cols-1 gap-2 mt-2">
              <div>
                <label className="block text-sm">Data da Procedência</label>
                <input type="date" value={reqDefData} onChange={(e) => setReqDefData(e.target.value)} className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent" />
              </div>
              <div>
                <label className="block text-sm">Crédito Simples (R$)</label>
                <input type="number" value={reqDefSimples} onChange={(e) => setReqDefSimples(e.target.value)} className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent" />
              </div>
              <div>
                <label className="block text-sm">Crédito em Dobro (R$)</label>
                <input type="number" value={reqDefDobro} onChange={(e) => setReqDefDobro(e.target.value)} className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent" />
              </div>
              <div>
                <label className="block text-sm">Data do Crédito em Dobro</label>
                <input type="datetime-local" value={reqDefDataDobro} onChange={(e) => setReqDefDataDobro(e.target.value)} className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent" />
              </div>
            </div>
          )}
        </div>
      )}

      <label className="block text-sm font-medium mb-1">Comentário (opcional)</label>
      <textarea
        value={reqMoveComment}
        onChange={(e) => setReqMoveComment(e.target.value)}
        rows={3}
        className="w-full p-2 rounded-md border border-[var(--border)] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
        placeholder="Escreva um comentário para o histórico..."
      />
      <div className="mt-4 flex gap-2 justify-end">
        <button onClick={() => setReqMoveOpen(false)} className="px-3 py-2 rounded-md border border-[var(--border)] hover:bg-[var(--border)]/20">Cancelar</button>
        <button
          onClick={() => {
            setReqMoveOpen(false);
            const extra = reqDestinoStatus === 'Aprovado' ? {
              etapa: reqDestinoEtapa,
              sub_etapa: reqDestinoSub,
              deferimento: (reqPreencherDeferimento ? {
                DataProcedencia: toISODateFromPt(reqDefData) || '',
                CreditoSimples: reqDefSimples !== '' ? Number(reqDefSimples) : null,
                CreditoDobro: reqDefDobro !== '' ? Number(reqDefDobro) : null,
                DataCreditoDobro: toISODateTimeFromPt(reqDefDataDobro) || '',
              } : null),
            } : {};
            handleUpdateRequisicao(reqMoveTarget.id, reqDestinoStatus, reqMoveComment, extra);
          }}
          className="px-3 py-2 rounded-md bg-[var(--accent)] text-[var(--fg)]"
        >
          Confirmar
        </button>
      </div>
    </div>
  </div>
  );
}
