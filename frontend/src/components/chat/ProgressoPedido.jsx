// src/components/chat/ProgressoPedido.jsx — barra de andamento "estimada" do pedido no chat da equipe
// (saiu do GlobalChatWidget.jsx em 09/12/2026, sem mudança de comportamento).
import React from 'react';

export function ProgressoPedido({ prog }) {
  const [, setTick] = React.useState(0);
  React.useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 200); return () => clearInterval(t); }, []);
  const dec = Date.now() - prog.inicio;
  const r = dec / prog.media;
  // até ~90% no tempo médio; depois vai devagar até 97% (nunca "mente" que acabou)
  const pct = Math.min(97, r <= 1 ? r * 90 : 90 + 7 * (1 - Math.exp(-(r - 1) * 1.5)));
  const idx = Math.min(prog.etapas.length - 1, Math.floor((pct / 100) * prog.etapas.length));
  return (
    <div style={{ display: 'grid', gap: 5, minWidth: 210 }}>
      <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>{prog.etapas[idx]}</span>
      <div style={{ height: 5, borderRadius: 4, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: 'var(--gradient-primary, var(--accent))', transition: 'width .2s linear' }} />
      </div>
      <span style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.4)' }}>
        {Math.round(pct)}% · estimado · {Math.round(dec / 1000)}s{prog.media > 15000 ? ` de ~${Math.round(prog.media / 1000)}s` : ''}
      </span>
    </div>
  );
}

