// src/pages/requisicoes/EscreverEmailModal.jsx
// Escrita do e-mail da requisição.
import ReactQuill from 'react-quill';
import { Paperclip } from 'lucide-react';
import { EMAIL_EDITOR_MODULES } from './constantes.js';

export default function EscreverEmailModal({
  setReqEmailOpen,
  reqEmailPos,
  reqEmailDragRef,
  setReqEmailPos,
  setReqEmailMinimized,
  reqEmail,
  setReqEmail,
  reqSaving,
  handleReqSendEmail,
}) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
    <div className="absolute inset-0 bg-black/50" onClick={() => setReqEmailOpen(false)} />
    <div
      className="relative w-full max-w-6xl bg-[var(--panel)] border border-[var(--panel-border)] rounded-lg shadow-xl p-5"
      style={{
        transform: `translate(${reqEmailPos.x}px, ${reqEmailPos.y}px)`,
      }}
    >
      <div
        className="flex items-center justify-between gap-2 cursor-move select-none"
        onMouseDown={(e) => {
          const ref = reqEmailDragRef.current;
          ref.dragging = true;
          ref.startX = e.clientX;
          ref.startY = e.clientY;
          ref.baseX = reqEmailPos.x;
          ref.baseY = reqEmailPos.y;
          const handleMove = (ev) => {
            if (!ref.dragging) return;
            const dx = ev.clientX - ref.startX;
            const dy = ev.clientY - ref.startY;
            setReqEmailPos({ x: ref.baseX + dx, y: ref.baseY + dy });
          };
          const handleUp = () => {
            ref.dragging = false;
            window.removeEventListener('mousemove', handleMove);
            window.removeEventListener('mouseup', handleUp);
          };
          window.addEventListener('mousemove', handleMove);
          window.addEventListener('mouseup', handleUp);
        }}
      >
        <div className="text-lg font-bold">E-mail</div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-outline text-xs"
            onClick={() => setReqEmailMinimized(true)}
          >
            Minimizar
          </button>
          <button
            type="button"
            className="btn-outline text-xs"
            onClick={() => setReqEmailOpen(false)}
          >
            Fechar
          </button>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <input
          className="input-themed w-full"
          placeholder="Destinatário"
          value={reqEmail.to}
          onChange={(e) => setReqEmail((prev) => ({ ...prev, to: e.target.value }))}
        />
        <input
          className="input-themed w-full"
          placeholder="Cc (opcional)"
          value={reqEmail.cc}
          onChange={(e) => setReqEmail((prev) => ({ ...prev, cc: e.target.value }))}
        />
        <input
          className="input-themed w-full"
          placeholder="Assunto"
          value={reqEmail.subject}
          onChange={(e) =>
            setReqEmail((prev) => ({ ...prev, subject: e.target.value }))
          }
        />
        <ReactQuill
          theme="snow"
          value={reqEmail.body}
          onChange={(value) => setReqEmail((prev) => ({ ...prev, body: value }))}
          modules={EMAIL_EDITOR_MODULES}
          className="bg-[var(--panel)] text-[var(--fg)] rounded border panel-border min-h-[280px]"
        />
        <div className="rounded border panel-border bg-[var(--panel)]/20 p-2 text-xs">
          <div className="text-[11px] uppercase font-semibold opacity-70 mb-1">Assinatura fixa</div>
          <img src="/assinatura_complaint.png" alt="assinatura" className="max-w-[260px] h-auto" />
        </div>
        <div className="flex items-center gap-2">
          <label className="btn-outline text-xs cursor-pointer inline-flex items-center gap-2">
            <Paperclip size={14} />
            Anexar arquivos
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) =>
                setReqEmail((prev) => ({
                  ...prev,
                  attachments: Array.from(e.target.files || []),
                }))
              }
            />
          </label>
          <div className="text-[11px] opacity-70">
            {reqEmail.attachments?.length
              ? `${reqEmail.attachments.length} arquivo(s)`
              : 'Sem anexos'}
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            className="btn-themed text-xs"
            disabled={reqSaving}
            onClick={handleReqSendEmail}
          >
            Enviar e vincular
          </button>
        </div>
      </div>
    </div>
  </div>
  );
}
