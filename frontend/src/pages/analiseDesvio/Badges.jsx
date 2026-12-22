// src/pages/analiseDesvio/Badges.jsx
import { fichaTooltip } from '../../data/fichasCatalogo';
import { FICHA_COLORS } from './comum.js';

/* ────────────────────────────────────────────────────────────────────────────
   FichasBadge
   ──────────────────────────────────────────────────────────────────────────── */

export function FichasBadge({ fichas }) {
  if (!fichas?.length) return <span className="text-[color-mix(in_srgb,var(--fg)_55%,transparent)]">—</span>;
  return (
    <div className="flex flex-wrap gap-0.5">
      {fichas.map(f => {
        const cor  = FICHA_COLORS[f] ?? 'color-mix(in srgb, var(--fg) 55%, transparent)';
        const tip  = fichaTooltip(f); // explicação completa (o que é + como conferir + base)
        return (
          <span key={f} title={tip}
            style={{ backgroundColor: `color-mix(in srgb, ${cor} 20%, transparent)`, color: cor, border: `1px solid color-mix(in srgb, ${cor} 33%, transparent)` }}
            className="px-1 py-0 rounded text-[10px] font-bold inline-block cursor-help">
            {f}
          </span>
        );
      })}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   Status / Confiança
   ──────────────────────────────────────────────────────────────────────────── */

export function StatusBadge({ status }) {
  const cores = {
    CONFIRMADO:   'bg-[color-mix(in_srgb,var(--success)_20%,transparent)] text-[var(--success)] border-[color-mix(in_srgb,var(--success)_40%,transparent)]',
    INCONCLUSIVO: 'bg-[color-mix(in_srgb,var(--warning)_20%,transparent)] text-[var(--warning)] border-[color-mix(in_srgb,var(--warning)_40%,transparent)]',
    REFUTADO:     'bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_40%,transparent)]',
    PENDENTE:     'bg-[color-mix(in_srgb,var(--fg)_20%,transparent)] text-[color-mix(in_srgb,var(--fg)_55%,transparent)] border-[color-mix(in_srgb,var(--fg)_40%,transparent)]',
    APONTADO:     'bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_40%,transparent)]',
  };
  const label = { APONTADO: 'Apontado' };
  return (
    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${cores[status] ?? cores.PENDENTE}`}>
      {label[status] || status || 'PENDENTE'}
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   ⭐ v19 — Status de passibilidade (color-coded por gravidade)
   ──────────────────────────────────────────────────────────────────────────── */

// 2026-05-11 — removida apenas PASSIVEL_DOCUMENTAL_ABUSIVO (classificação por
// Y/REN descontinuada). Adicionada PARCELAMENTO_SOBREPOSTO (Art.323 sobre
// Art.113 não paga — único realmente problemático). TEM_PARCELAMENTO substitui
// PARCELAMENTO_LEGITIMO_REVISAR (agora puramente informativo).
export const PASSIBILIDADE_CONFIG = {
  PARCELAMENTO_SOBREPOSTO: {
    label: 'Parc. sobreposto',
    short: 'SOBREPOSTO',
    cor: 'bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_40%,transparent)]',
    desc: 'Art.323 incidindo sobre Art.113 ainda não pago — único caso realmente problemático',
    prioridade: 1,
  },
  PASSIVEL_CICLO_INFINITO: {
    label: 'Ciclo infinito',
    short: 'CICLO',
    cor: 'bg-[color-mix(in_srgb,var(--accent-3)_20%,transparent)] text-[var(--accent-3)] border-[color-mix(in_srgb,var(--accent-3)_40%,transparent)]',
    desc: 'Ciclo infinito Art.113 detectado',
    prioridade: 2,
  },
  TEM_PARCELAMENTO: {
    label: 'Tem parcelamento',
    short: 'PARCELAMENTO',
    cor: 'bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_40%,transparent)]',
    desc: 'Parcelamento Art.113/323 detectado (informativo, sem juízo de abusividade)',
    prioridade: 3,
  },
  COMPENSADO_NEUTRALIZADO: {
    label: 'Compensado',
    short: 'COMPENSADO',
    cor: 'bg-[color-mix(in_srgb,var(--fg)_20%,transparent)] text-[color-mix(in_srgb,var(--fg)_55%,transparent)] border-[color-mix(in_srgb,var(--fg)_40%,transparent)]',
    desc: 'Cliente já está sendo restituído (compensação ativa ou devolução em dobro) — descartar',
    prioridade: 4,
  },
};

export function PassibilidadeBadge({ status }) {
  if (!status) return <span className="opacity-30 text-[10px]">—</span>;
  const cfg = PASSIBILIDADE_CONFIG[status] || {
    label: status,
    short: status,
    cor: 'bg-[color-mix(in_srgb,var(--fg)_20%,transparent)] text-[color-mix(in_srgb,var(--fg)_55%,transparent)] border-[color-mix(in_srgb,var(--fg)_40%,transparent)]',
    desc: status,
  };
  return (
    <span
      title={cfg.desc}
      className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${cfg.cor}`}
    >
      {cfg.short}
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   ⭐ v19 — DetalhesV19 — renderiza as 9 seções do JSON novo
   ──────────────────────────────────────────────────────────────────────────── */

export function KV({ label, value, mono = false, currency = false, bool = false }) {
  if (value === null || value === undefined || value === '') {
    return (
      <div className="flex justify-between text-[11px] py-0.5 border-b border-[var(--cpv2-border)]/30">
        <span className="opacity-50">{label}</span>
        <span className="opacity-30">—</span>
      </div>
    );
  }
  let txt = String(value);
  if (currency) {
    const n = Number(value);
    txt = Number.isFinite(n) ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : String(value);
  } else if (bool) {
    txt = value === true || value === 1 ? '✓ sim' : '— não';
  }
  return (
    <div className="flex justify-between text-[11px] py-0.5 border-b border-[var(--cpv2-border)]/30 gap-2">
      <span className="opacity-60 flex-shrink-0">{label}</span>
      <span className={mono ? 'font-mono text-right' : 'text-right'} title={txt}>{txt}</span>
    </div>
  );
}

export function Secao({ titulo, children, cor }) {
  return (
    <div className="rounded-md border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] p-2.5">
      <div className="text-[10px] uppercase tracking-wider font-semibold mb-1.5"
           style={{ color: cor || 'inherit' }}>
        {titulo}
      </div>
      {children}
    </div>
  );
}
