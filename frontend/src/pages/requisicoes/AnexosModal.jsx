// src/pages/requisicoes/AnexosModal.jsx
// Lista de anexos da requisição.
import { Paperclip } from 'lucide-react';
import { withAuthToken } from '../../services/apiClient';

export default function AnexosModal({ setReqAnexosOpen, reqAnexosList }) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
    <div className="absolute inset-0 bg-black/50" onClick={() => setReqAnexosOpen(false)} />
    <div className="relative w-full max-w-xl bg-[var(--panel)] border border-[var(--panel-border)] rounded-lg shadow-xl p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-lg font-bold">Anexos da requisição</div>
        <button
          type="button"
          className="btn-outline text-xs"
          onClick={() => setReqAnexosOpen(false)}
        >
          Fechar
        </button>
      </div>
      <div className="mt-3 space-y-2 max-h-[60vh] overflow-auto text-sm">
        {reqAnexosList.length === 0 ? (
          <div className="opacity-70">Sem anexos.</div>
        ) : (
          reqAnexosList.map((a, idx) => {
            const path = String(a.url || a.caminho_arquivo || '').trim();
            const href = path.startsWith('http')
              ? path
              : path
              ? `/${path.replace(/^\/+/, '')}`
              : '';
            const nome = a.nome_arquivo || a.nome || `Anexo ${idx + 1}`;
            return (
              <div key={`req-anx-${idx}`} className="flex items-center gap-2">
                <Paperclip size={14} />
                {href ? (
                  <a
                    className="text-[var(--accent)] underline break-all"
                    href={withAuthToken(href)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {nome}
                  </a>
                ) : (
                  <span className="break-all">{nome}</span>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  </div>
  );
}
