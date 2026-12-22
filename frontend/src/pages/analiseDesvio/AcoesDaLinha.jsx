// src/pages/analiseDesvio/AcoesDaLinha.jsx
import { useEffect, useRef, useState } from 'react';
import apiClient from '../../services/apiClient';
import { getRowLink } from './comum.js';

/* ────────────────────────────────────────────────────────────────────────────
   Menu de ações por linha
   ──────────────────────────────────────────────────────────────────────────── */

// Popup "Encaminhar": baixar TODAS as faturas da unidade em .zip OU passá-las no
// OCR Inteligente (cria job populado dos links e navega pra tela OcrLote).
export function EncaminharPopup({ row, onClose, navigate }) {
  const [busy, setBusy] = useState('');
  const inst = String(row?.numero_instalacao || row?.UC || row?.uc || '').trim();
  const emp = String(row?.cod_empresa || row?.Cod_Empresa || '').trim();
  const baixarZip = async () => {
    if (!inst) { alert('Unidade sem número de instalação.'); return; }
    setBusy('zip');
    try {
      const res = await apiClient.get('/api/v1/faturas/download-zip', { params: { inst, empresa: emp }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a'); a.href = url; a.download = `faturas_${inst}.zip`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      onClose();
    } catch (e) {
      let msg = e?.response?.data?.error || e.message;
      try { if (e?.response?.data instanceof Blob) { const t = JSON.parse(await e.response.data.text()); msg = t?.error || msg; } } catch { /* keep msg */ }
      alert('Falha no download: ' + msg);
    } finally { setBusy(''); }
  };
  const passarOcr = () => {
    if (!inst) { alert('Unidade sem número de instalação.'); return; }
    // Navega IMEDIATO pra tela do OCR Inteligente com a unidade — o cronômetro já começa
    // e a tela mostra "inserindo faturas…" enquanto o backend baixa os PDFs e roda o job.
    onClose();
    navigate(`/ocr-lote?unidade=${encodeURIComponent(inst)}&empresa=${encodeURIComponent(emp)}`);
  };
  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="w-[min(92vw,460px)] rounded-xl border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Encaminhar unidade</h3>
        <div className="text-xs opacity-60 mb-4">Instalação <span className="font-mono">{inst || '—'}</span> — aplica a TODAS as faturas desta unidade.</div>
        <div className="flex flex-col gap-2">
          <button className="cpv2-btn cpv2-btn--primary" disabled={!!busy} onClick={baixarZip}>
            {busy === 'zip' ? '⏳ Baixando…' : '⬇️ Baixar todas as faturas (.zip)'}
          </button>
          <button className="cpv2-btn" disabled={!!busy} onClick={passarOcr}
            style={{ background: 'linear-gradient(135deg,#1d4ed8,#3b82f6,#60a5fa)', color: '#fff', border: 'none' }}>
            {busy === 'ocr' ? '⏳ Preparando…' : '⚡ Passar no OCR Inteligente'}
          </button>
          <button className="cpv2-btn" disabled={!!busy} onClick={onClose}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

export function AcoesMenu({ row, onAction, onClose, anchor }) {
  const ref = useRef(null);
  useEffect(() => {
    const click = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', click);
    return () => document.removeEventListener('mousedown', click);
  }, [onClose]);

  const top = anchor?.bottom ?? 0;
  const left = Math.max(8, (anchor?.right ?? 0) - 220);

  return (
    <div ref={ref}
      className="fixed z-[9998] w-56 rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] shadow-xl py-1"
      style={{ top: top + 4, left }}
    >
      <button onClick={() => onAction('ia')}
        className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--cpv2-surface)] flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]"/>
        Analisar com IA
      </button>
      <button onClick={() => onAction('requisicao')}
        className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--cpv2-surface)] flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]"/>
        Abrir Requisição
      </button>
      <button onClick={() => onAction('historico')}
        className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--cpv2-surface)] flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--warning)]"/>
        Ver Histórico (gráfico)
      </button>
      <button onClick={() => onAction('encaminhar')}
        className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--cpv2-surface)] flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]"/>
        Encaminhar (todas da unidade)
      </button>
      {getRowLink(row) && (
        <>
          <div className="border-t border-[var(--cpv2-border)] my-1"/>
          <a href={getRowLink(row)} target="_blank" rel="noreferrer"
            className="block px-3 py-2 text-sm hover:bg-[var(--cpv2-surface)] text-[var(--accent)]">
            Abrir PDF da fatura ↗
          </a>
        </>
      )}
    </div>
  );
}
