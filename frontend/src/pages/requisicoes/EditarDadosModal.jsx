// src/pages/requisicoes/EditarDadosModal.jsx
// Edição dos dados da requisição.
import api from '../../services/apiClient';

export default function EditarDadosModal({ setReqInfoEditOpen, reqInfoDraft, setReqInfoDraft, reqSaving, saveReqInfoEdit }) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
    <div className="absolute inset-0 bg-black/60" onClick={() => setReqInfoEditOpen(false)} />
    <div className="relative w-full max-w-3xl bg-[var(--panel-processos)] border panel-border rounded-lg shadow-xl p-5">
      <div className="flex items-center justify-between">
        <div className="text-lg font-bold">Editar informações da requisição</div>
        <button
          className="btn-outline"
          type="button"
          onClick={() => setReqInfoEditOpen(false)}
        >
          Fechar
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-[11px] uppercase tracking-wide">UC</label>
          <input
            className="input-themed w-full mt-1"
            value={reqInfoDraft.uc}
            onChange={(e) => setReqInfoDraft((prev) => ({ ...prev, uc: e.target.value }))}
            onBlur={async (e) => {
              // Busca automática no sgeeasy (UC + UCs_Anteriores) ao sair do campo.
              const ucv = String(e.target.value || '').trim();
              if (ucv.replace(/\D/g, '').length < 4) return;
              try {
                const { data } = await api.get('/api/v1/faturas/buscar-uc', { params: { uc: ucv } });
                if (data) {
                  setReqInfoDraft((prev) => ({
                    ...prev,
                    cliente: prev.cliente || data.cliente || data.razao_social || '',
                    concessionaria: prev.concessionaria || data.concessionaria || '',
                    link_fatura: prev.link_fatura || data.ultimo_link || '',
                  }));
                }
              } catch { /* UC não encontrada no sgeeasy — ignora */ }
            }}
          />
        </div>
        <div>
          <label className="text-[11px] uppercase tracking-wide">Cliente</label>
          <input
            className="input-themed w-full mt-1"
            value={reqInfoDraft.cliente}
            onChange={(e) => setReqInfoDraft((prev) => ({ ...prev, cliente: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-[11px] uppercase tracking-wide">Concessionária</label>
          <input
            className="input-themed w-full mt-1"
            value={reqInfoDraft.concessionaria}
            onChange={(e) => setReqInfoDraft((prev) => ({ ...prev, concessionaria: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-[11px] uppercase tracking-wide">Valor estimado</label>
          <input
            className="input-themed w-full mt-1"
            value={reqInfoDraft.valor_estimado}
            onChange={(e) => setReqInfoDraft((prev) => ({ ...prev, valor_estimado: e.target.value }))}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] uppercase tracking-wide">Link de fatura</label>
          <input
            className="input-themed w-full mt-1"
            value={reqInfoDraft.link_fatura}
            onChange={(e) => setReqInfoDraft((prev) => ({ ...prev, link_fatura: e.target.value }))}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] uppercase tracking-wide">Períodos de irregularidade</label>
          <input
            className="input-themed w-full mt-1"
            value={reqInfoDraft.periodos_irregularidade}
            onChange={(e) =>
              setReqInfoDraft((prev) => ({ ...prev, periodos_irregularidade: e.target.value }))
            }
          />
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] uppercase tracking-wide">Descrição</label>
          <textarea
            rows={3}
            className="input-themed w-full mt-1"
            value={reqInfoDraft.descricao_irregularidade}
            onChange={(e) =>
              setReqInfoDraft((prev) => ({ ...prev, descricao_irregularidade: e.target.value }))
            }
          />
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] uppercase tracking-wide">Endereço completo</label>
          <textarea
            rows={2}
            className="input-themed w-full mt-1"
            value={reqInfoDraft.endereco_completo}
            onChange={(e) =>
              setReqInfoDraft((prev) => ({ ...prev, endereco_completo: e.target.value }))
            }
          />
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-outline" type="button" onClick={() => setReqInfoEditOpen(false)}>
          Cancelar
        </button>
        <button className="btn-themed" type="button" disabled={reqSaving} onClick={saveReqInfoEdit}>
          Salvar
        </button>
      </div>
    </div>
  </div>
  );
}
