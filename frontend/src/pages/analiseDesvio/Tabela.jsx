// src/pages/analiseDesvio/Tabela.jsx
import { FICHAS } from './comum.js';

/* ────────────────────────────────────────────────────────────────────────────
   Filtros
   ──────────────────────────────────────────────────────────────────────────── */

export function FiltrosBar({ filtros, setFiltros, ficha, setFicha, fichaCounts, mostrarFicha, frcMode }) {
  const upd = (k) => (e) => setFiltros({ ...filtros, [k]: e.target.value });
  const clear = () => setFiltros({
    empresa: '', busca: '', valorMin: '', valorMax: '', desvioMin: '', periodoIni: '', periodoFim: '', passibilidade: '',
  });

  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-3 space-y-2">
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
        {!frcMode && (
        <input value={filtros.empresa} onChange={upd('empresa')} placeholder="Empresa"
          className="px-2 py-1.5 text-xs rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)]"/>
        )}
        <input value={filtros.busca} onChange={upd('busca')} placeholder="🔍 buscar unidade, concessionária ou cliente (desta aba)"
          className="px-2 py-1.5 text-xs rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)] col-span-2"/>
        <input value={filtros.desvioMin} onChange={upd('desvioMin')} placeholder="Desvio min %" type="number"
          className="px-2 py-1.5 text-xs rounded border border-[var(--cpv2-border)] bg-[var(--cpv2-surface-2)]"/>
        <button onClick={clear}
          className="px-2 py-1.5 text-xs rounded border border-[var(--cpv2-border)] hover:bg-[var(--cpv2-surface-2)]">
          Limpar
        </button>
      </div>

      {mostrarFicha && (
        <div className="flex flex-wrap gap-1 pt-1 border-t border-[var(--cpv2-border)]">
          <span className="text-[10px] opacity-50 self-center mr-1">FICHA:</span>
          {FICHAS.map(f => {
            const ativo = ficha === f.id;
            const c = fichaCounts?.[f.id] ?? 0;
            return (
              <button key={f.id} onClick={() => setFicha(f.id)}
                className="px-2 py-0.5 rounded text-[10px] font-bold transition"
                style={{
                  background: ativo ? f.cor : `color-mix(in srgb, ${f.cor} 13%, transparent)`,
                  color: ativo ? '#fff' : f.cor,
                  border: `1px solid color-mix(in srgb, ${f.cor} 33%, transparent)`,
                }}
                title={f.nome}>
                {f.label} {c > 0 && <span className="opacity-70">·{c}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SortTh({ col, align = 'left', sort, onClick, children }) {
  const ativo = sort?.col === col;
  const seta  = ativo ? (sort.dir === 'asc' ? '▲' : '▼') : '↕';
  const alignCls = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
  return (
    <th
      onClick={() => onClick?.(col)}
      className={`px-3 py-2 ${alignCls} cursor-pointer select-none hover:bg-[var(--cpv2-surface)] transition`}
      title={`Ordenar por ${typeof children === 'string' ? children : col}`}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        <span className={`text-[10px] ${ativo ? 'opacity-100 text-[var(--accent)]' : 'opacity-30'}`}>{seta}</span>
      </span>
    </th>
  );
}

export function Card({ label, value, cor }) {
  return (
    <div className="cpv2-kpi">
      <div className="cpv2-kpi__label">{label}</div>
      <div className="cpv2-kpi__value" style={{ color: cor || 'inherit' }}>{value}</div>
    </div>
  );
}
