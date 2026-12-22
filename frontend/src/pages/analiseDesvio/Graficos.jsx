// src/pages/analiseDesvio/Graficos.jsx
import { useMemo } from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine, ReferenceArea, ScatterChart, Scatter, ZAxis, Cell } from 'recharts';
import { extractFichas, SEVERITY_COLORS, fmtPct, fmtCurrency, SEVERITY_LABELS } from './comum.js';

/* ────────────────────────────────────────────────────────────────────────────
   Matriz de Risco — scatter Desvio % × Valor R$
   ──────────────────────────────────────────────────────────────────────────── */

export function RiscoMatrizChart({ rows }) {
  const pts = useMemo(() => {
    const groups = {};
    rows.forEach(r => {
      const uc = String(r.UC ?? r.uc ?? r.id ?? '').trim();
      if (!uc) return;
      const x = parseFloat(r.desvio_pct_max ?? r.desvio_pct);
      const y = parseFloat(r.RS_Total_Fatura ?? r.valor);
      const peso = parseInt(r.peso_alerta_max ?? 1, 10) || 1;
      if (!groups[uc]) groups[uc] = { uc, xs: [], ys: [], pesos: [], fichas: new Set() };
      if (!Number.isNaN(x)) groups[uc].xs.push(x);
      if (!Number.isNaN(y)) groups[uc].ys.push(y);
      groups[uc].pesos.push(peso);
      extractFichas(r.fichas_aplicadas).forEach(f => groups[uc].fichas.add(f));
    });

    return Object.values(groups).map(g => {
      const x = g.xs.length ? Math.max(...g.xs) : 0;
      const y = g.ys.length ? Math.max(...g.ys) : 0;
      if (!x && !y) return null;
      const peso = Math.max(...g.pesos);
      return {
        x, y, z: Math.max(1, peso) * 18, peso,
        uc: g.uc, fichas: [...g.fichas].join(', '),
      };
    }).filter(Boolean);
  }, [rows]);

  const medX = useMemo(() => {
    if (!pts.length) return 0;
    const s = [...pts].sort((a, b) => a.x - b.x);
    return s[Math.floor(s.length / 2)]?.x ?? 0;
  }, [pts]);
  const medY = useMemo(() => {
    if (!pts.length) return 0;
    const s = [...pts].sort((a, b) => a.y - b.y);
    return s[Math.floor(s.length / 2)]?.y ?? 0;
  }, [pts]);

  if (pts.length === 0) return (
    <div className="flex items-center justify-center h-32 text-xs opacity-30">
      Sem dados de desvio × valor para exibir matriz
    </div>
  );

  const fmtMoeda = (v) => v >= 1000 ? `R$${(v/1000).toFixed(0)}k` : `R$${v.toFixed(0)}`;

  const CustomTooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const d = payload[0]?.payload; if (!d) return null;
    const col = SEVERITY_COLORS[d.peso] ?? 'color-mix(in srgb, var(--fg) 55%, transparent)';
    return (
      <div className="rounded-lg border px-3 py-2 text-xs shadow-xl"
        style={{ background: 'var(--card)', borderColor: `color-mix(in srgb, ${col} 35%, transparent)`, color: 'var(--fg)', minWidth: 180 }}>
        <div className="font-bold font-mono mb-1" style={{ color: col }}>UC {d.uc}</div>
        {d.fichas && <div className="opacity-70 mb-1">{d.fichas}</div>}
        <div>Desvio: <span style={{ color: col }} className="font-semibold">{fmtPct(d.x)}</span></div>
        <div>Valor: <span className="font-semibold">{fmtCurrency(d.y)}</span></div>
        <div>Severidade: <span style={{ color: col }}>{SEVERITY_LABELS[d.peso]}</span></div>
      </div>
    );
  };

  const byPeso = [5,4,3,2,1].map(p => ({
    p, color: SEVERITY_COLORS[p], label: SEVERITY_LABELS[p],
    data: pts.filter(d => d.peso === p),
  })).filter(g => g.data.length > 0);

  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-3">
      <div className="flex items-center justify-between mb-2">
        <div>
          <div className="text-[11px] font-bold tracking-wide opacity-80">MATRIZ DE RISCO</div>
          <div className="text-[9px] opacity-40">{pts.length} UCs · pior mês histórico</div>
        </div>
        <div className="flex items-center gap-3 text-[10px] opacity-60">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{background:'var(--danger)'}}/> ACT NOW</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{background:'var(--warning)'}}/> Monitorar</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{background:'var(--success)'}}/> Baixo</span>
        </div>
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <ScatterChart margin={{ top: 8, right: 28, bottom: 24, left: 12 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="color-mix(in srgb, var(--fg) 8%, transparent)" />
          <XAxis dataKey="x" name="Desvio" type="number" unit="%" domain={['auto','auto']}
            tick={{ fontSize: 9, fill: 'color-mix(in srgb, var(--fg) 55%, transparent)' }}
            label={{ value: 'Desvio %', position: 'insideBottom', offset: -10, fontSize: 10, fill: 'color-mix(in srgb, var(--fg) 55%, transparent)' }} />
          <YAxis dataKey="y" name="Valor" type="number" tickFormatter={fmtMoeda}
            tick={{ fontSize: 9, fill: 'color-mix(in srgb, var(--fg) 55%, transparent)' }}
            label={{ value: 'Valor', angle: -90, position: 'insideLeft', offset: 10, fontSize: 10, fill: 'color-mix(in srgb, var(--fg) 55%, transparent)' }} />
          <ZAxis dataKey="z" range={[40, 220]} />
          <Tooltip content={<CustomTooltip />} />
          <ReferenceLine x={medX} stroke="color-mix(in srgb, var(--fg) 15%, transparent)" strokeDasharray="5 3"/>
          <ReferenceLine y={medY} stroke="color-mix(in srgb, var(--fg) 15%, transparent)" strokeDasharray="5 3"/>
          <ReferenceArea x1={medX} y1={medY} fill="color-mix(in srgb, var(--danger) 6%, transparent)" />
          <ReferenceArea x2={medX} y1={medY} fill="color-mix(in srgb, var(--warning) 4%, transparent)" />
          <ReferenceArea x1={medX} y2={medY} fill="color-mix(in srgb, var(--warning) 3%, transparent)" />
          {byPeso.map(({ p, color, label, data }) => (
            <Scatter key={p} name={label} data={data} fill={color} fillOpacity={0.8} />
          ))}
          <Legend iconSize={8} iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 4, color: 'color-mix(in srgb, var(--fg) 55%, transparent)' }} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   Histórico Drawer (gráfico de barras com onClick)
   ──────────────────────────────────────────────────────────────────────────── */

// Teto robusto do eixo Y: capa em ~4× a mediana quando há outlier (misparse de consumo),
// pra as barras normais não sumirem. Retorna [0, cap] ou null (auto).
export function robustKwhDomain(vals) {
  const vs = (vals || []).map(Number).filter((v) => v > 0).sort((a, b) => a - b);
  if (vs.length < 3) return null;
  const med = vs[Math.floor(vs.length / 2)];
  const max = vs[vs.length - 1];
  return (med > 0 && max > med * 4) ? [0, Math.ceil(med * 4)] : null;
}

export function MiniChart({ titulo, dados, dataKey, cor, onBarClick, formatTip, media,
                    dataKey2, cor2, label1, label2, noScroll = false,
                    baselineKey }) {
  const hasSecond = !!dataKey2;
  const Tip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const d = payload[0]?.payload;
    const val1 = Number(d[dataKey] ?? 0);
    const val2 = hasSecond ? Number(d[dataKey2] ?? 0) : null;
    const valExibir = val1 > 0 ? val1 : (val2 ?? 0);
    // "Geral" = vs média de todas as faturas (inclui esta) — como sempre foi.
    const devPct = media > 0 ? ((valExibir - media) / media * 100) : null;
    // "Específico" = vs média das outras faturas (exclui esta) — proxy do
    // que o motor SQL faz na janela de 12 meses anteriores. Mostra o pico
    // sem diluição. Ex: pico 500 com 5x100 → +200% (geral) vs +400% (específico).
    const baselineFatura = baselineKey ? Number(d[baselineKey] ?? 0) : 0;
    const devFatura = baselineFatura > 0 ? ((valExibir - baselineFatura) / baselineFatura * 100) : null;
    return (
      <div
        className="rounded border px-3 py-2 text-xs shadow-lg"
        style={{
          background: 'var(--card)',
          borderColor: 'color-mix(in srgb, var(--fg) 40%, transparent)',
          color: 'var(--fg)',
        }}
      >
        <div className="font-mono font-bold" style={{ color: 'var(--warning)' }}>
          {d.mesLabel || d.mes}
          {d.numeroFatura && (
            <span className="ml-2 text-[10px] font-normal opacity-70">
              · NF {d.numeroFatura}
            </span>
          )}
        </div>
        <div className="font-semibold flex items-center gap-2 mt-0.5" style={{ color: 'var(--fg)' }}>
          <span className="inline-block w-2 h-2 rounded-sm" style={{background: cor}}/>
          {label1 || 'fatura'}: {formatTip ? formatTip(val1) : val1}
        </div>
        {hasSecond && (
          <div className="font-semibold flex items-center gap-2 mt-0.5 opacity-80">
            <span className="inline-block w-2 h-2 rounded-sm border border-dashed" style={{borderColor: cor2}}/>
            {label2 || 'histórico'}: {formatTip ? formatTip(val2) : val2}
          </div>
        )}
        {devFatura !== null && (
          <div className={`text-[10px] mt-1 ${Math.abs(devFatura) > 50 ? 'text-[var(--warning)] font-bold' : 'opacity-70'}`}>
            <span className="opacity-70">desvio da fatura:</span>{' '}
            {devFatura >= 0 ? '+' : ''}{devFatura.toFixed(0)}%
            <span className="opacity-50"> (vs média histórica {formatTip ? formatTip(baselineFatura) : baselineFatura.toFixed(0)})</span>
          </div>
        )}
        {devPct !== null && (
          <div className={`text-[10px] mt-0.5 ${Math.abs(devPct) > 50 ? 'text-[color-mix(in_srgb,var(--accent-3)_80%,transparent)] font-semibold' : 'opacity-50'}`}>
            <span className="opacity-70">geral:</span>{' '}
            {devPct >= 0 ? '+' : ''}{devPct.toFixed(0)}%
            <span className="opacity-50"> (vs média UC {formatTip ? formatTip(media) : media.toFixed(0)})</span>
          </div>
        )}
        {/* Decisão IA refutou TODAS as flags candidatas — fatura era falso positivo.
            Mostra etiqueta "REFUTADO" pra rastreabilidade quando passa o mouse. */}
        {(() => {
          const ehConfirmado = String(d.decisaoFinal || '').toUpperCase() === 'CONFIRMADO';
          if (!ehConfirmado) return null;
          let confSet = new Set();
          try {
            const arr = JSON.parse(d.fichasConfirmadasRaw || '[]');
            if (Array.isArray(arr)) confSet = new Set(arr.map((s) => String(s).toUpperCase().trim()));
          } catch { /* json inválido */ }
          const motorTinhaFlags = (d.flagF01 + d.flagF02 + d.flagF03 + d.flagF04 + d.flagF05) > 0;
          const iaRefutouTudo = motorTinhaFlags && confSet.size === 0;
          if (!iaRefutouTudo) return null;
          return (
            <div className="text-[10px] mt-1 px-2 py-0.5 rounded font-bold inline-block"
                 style={{ background: 'color-mix(in srgb, var(--fg) 20%, transparent)', color: 'var(--fg)' }}>
              ✗ REFUTADO pela IA
            </div>
          );
        })()}
        {/* Flags do motor SQL — F02 / F03 / F04 / F05 */}
        {d.flagF02 === 1 && (
          <div className="text-[10px] mt-1 text-[var(--accent-3)]">
            📈 F02 — pico isolado de consumo
            {d.detalheF02 && <div className="opacity-70 mt-0.5">{d.detalheF02}</div>}
            {d.ressarcimentoEst > 0 && (
              <div className="mt-1 text-[var(--success)] font-semibold">
                💰 Ressarcimento estimado: {fmtCurrency(d.ressarcimentoEst)}
                {d.tarifaKwh > 0 && (
                  <span className="opacity-60 font-normal ml-1">
                    (tarifa {fmtCurrency(d.tarifaKwh)}/kWh)
                  </span>
                )}
              </div>
            )}
          </div>
        )}
        {d.flagF03 === 1 && (
          <div className="text-[10px] mt-1 text-[var(--warning)]">
            ⚠️ F03 — acúmulo (consumo represado)
            {d.detalheF03 && <div className="opacity-70 mt-0.5">{d.detalheF03}</div>}
          </div>
        )}
        {d.flagF04 === 1 && (
          <div className="text-[10px] mt-1 text-[#7c6f9c]">
            🔄 F04 — troca de medidor
            {d.detalheF04 && <div className="opacity-70 mt-0.5">{d.detalheF04}</div>}
          </div>
        )}
        {d.flagF05 === 1 && (
          <div className="text-[10px] mt-1 text-[var(--danger)]">
            🔗 F05 — quebra de continuidade
            {d.detalheF05 && <div className="opacity-70 mt-0.5">{d.detalheF05}</div>}
          </div>
        )}
        {d.link && (
          <div className="text-[10px] opacity-60 mt-1">
            clique para abrir fatura
            {d.numeroFatura && (
              <div className="opacity-50">
                confira NF {d.numeroFatura} no PDF — se divergir, link errado
              </div>
            )}
          </div>
        )}
        {!d.link && d.fonte === 'historico' && (
          <div className="text-[10px] opacity-40 mt-1 italic">apenas histórico (sem fatura)</div>
        )}
      </div>
    );
  };

  // Renderiza emoji em cima da barra para flags F02/F03/F04/F05
  const FlagMarkers = (props) => {
    const { x, y, width, payload } = props;
    if (!payload) return null;
    const cx = x + width / 2;
    const items = [];
    if (payload.flagF02 === 1) items.push('📈');
    if (payload.flagF03 === 1) items.push('⚠️');
    if (payload.flagF04 === 1) items.push(payload.f04Aprovado === 'true' ? '✅' : '🔄');
    if (payload.flagF05 === 1) items.push('🔗');
    if (items.length === 0) return null;
    return (
      <text x={cx} y={y - 4} textAnchor="middle" fontSize={11}>
        {items.join(' ')}
      </text>
    );
  };
  return (
    <div className="rounded-lg border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)] p-3">
      <div className="text-[11px] opacity-60 mb-2 flex items-center gap-2">
        {titulo}
        {hasSecond && (
          <span className="ml-2 flex items-center gap-2 text-[10px] opacity-80">
            <span className="inline-block w-2 h-2 rounded-sm" style={{background: cor}}/>
            {label1 || 'fatura'}
            <span className="inline-block w-3 border-t-2 border-dashed" style={{borderColor: cor2}}/>
            {label2 || 'histórico'}
          </span>
        )}
        {media > 0 && (
          <span className="ml-auto text-[10px] text-[var(--warning)] opacity-80">
            — média: {formatTip ? formatTip(media) : media.toFixed(0)}
          </span>
        )}
      </div>
      {/* Largura do gráfico cresce com o número de barras pra cada uma ter ~32px
          de área clicável. Wrapper externo permite scroll horizontal — quando
          noScroll=true, o caller envolve com um único scroll compartilhado. */}
      <div
        style={noScroll ? { width: 'fit-content' } : {
          overflowX: 'auto', overflowY: 'hidden', width: '100%',
          scrollbarWidth: 'thin', scrollbarColor: 'color-mix(in srgb, var(--fg) 40%, transparent) transparent',
        }}
      >
        <ComposedChart
          width={Math.max(720, dados.length * 32)}
          height={200}
          data={dados}
          margin={{ top: 8, right: 24, bottom: 28, left: 8 }}
          onClick={(state) => {
            const p = state?.activePayload?.[0];
            if (p?.payload) onBarClick({ payload: p.payload });
          }}
          style={{ cursor: 'pointer' }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="color-mix(in srgb, var(--fg) 8%, transparent)" />
          <XAxis dataKey="mes" tick={{ fontSize: 10, fill: 'color-mix(in srgb, var(--fg) 55%, transparent)' }} angle={-30} textAnchor="end" height={44} interval={0}/>
          <YAxis tick={{ fontSize: 9, fill: 'color-mix(in srgb, var(--fg) 55%, transparent)' }}
            tickFormatter={(v) => v >= 1000 ? `${(v/1000).toFixed(0)}k` : v.toString()}
            domain={robustKwhDomain((dados || []).map((d) => d[dataKey])) || undefined}
            allowDataOverflow={robustKwhDomain((dados || []).map((d) => d[dataKey])) != null}/>
          <Tooltip
            content={<Tip />}
            offset={20}
            allowEscapeViewBox={{ x: false, y: true }}
            cursor={{ fill: 'color-mix(in srgb, var(--fg) 10%, transparent)' }}
            wrapperStyle={{ zIndex: 50, pointerEvents: 'none' }}
          />
          {media > 0 && (
            <ReferenceLine y={media} stroke="var(--warning)" strokeDasharray="4 2" strokeWidth={1.5}
              label={{ value: 'média', fill: 'var(--warning)', fontSize: 9, position: 'insideRight' }} />
          )}
          {/* Barra: dataKey principal — clicável + marcadores 📈 ⚠️ 🔄 🔗
              O onClick do gráfico inteiro permite clicar acima da barra
              quando ela está pequena (consumo mínimo). */}
          <Bar dataKey={dataKey} fill={cor} radius={[3, 3, 0, 0]} cursor="pointer"
               maxBarSize={28} minPointSize={3}
               onClick={(data) => onBarClick({ payload: data })}
               label={<FlagMarkers />}>
            {dados.map((d, i) => {
              const temFatura = d.kwhConfirmado > 0 || d.valor > 0 || d.id;
              let fill = temFatura ? cor : 'color-mix(in srgb, var(--fg) 40%, transparent)';
              if (media > 0 && temFatura) {
                const dev = (Number(d[dataKey]) - media) / media;
                if (dev > 1.0 || dev < -0.9) fill = 'var(--danger)';
                else if (dev > 0.5 || dev < -0.5) fill = 'var(--accent-3)';
              }
              return <Cell key={i} fill={fill} />;
            })}
          </Bar>
          {/* Linha tracejada: dataKey2 (histórico) — sobreposto sem competir por espaço horizontal */}
          {hasSecond && (
            <Line type="monotone" dataKey={dataKey2}
                  stroke={cor2} strokeWidth={1.8} strokeDasharray="4 3"
                  dot={{ r: 2.5, fill: cor2, strokeWidth: 0 }} activeDot={{ r: 4 }}
                  isAnimationActive={false} />
          )}
        </ComposedChart>
      </div>
    </div>
  );
}
