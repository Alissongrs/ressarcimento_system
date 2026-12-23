import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import apiClient from '../services/apiClient';
import { ROTULO_CREDITO } from '../lib/creditosUsina';

// Créditos da usina mês a mês (GET /api/v1/usinas/balanco): injetada × compensada × enviada às beneficiárias × saldo.
// "—" = a fatura não traz o número (não é zero).

const kwh = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 }));
const mesBR = (m) => (m && m.length >= 7 ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : m || '—');
const VAZIO = [];
const COR = { injetada: '#2b8fd6', compensada: '#16a34a', enviada: '#7c6f9c', saldo: '#d97706' };

const COLS = [
  ['injetada', 'Injetada', 'Energia que a usina colocou na rede no mês'],
  ['compensada', 'Compensada na UC', 'Crédito usado na própria conta da usina'],
  ['enviada', 'Enviada às beneficiárias', 'Transferência ou rateio impresso na conta'],
  ['expirada', 'Expirada', 'Crédito que perdeu a validade no mês'],
  ['saldo_anterior', 'Saldo anterior', 'O que esta fatura imprime como saldo de abertura'],
  ['saldo', 'Saldo do mês', 'Saldo de fechamento impresso'],
  ['saida_nao_impressa', 'Diferença não impressa',
    'Saldo anterior + injetada − compensada − enviada − expirada − saldo do mês'],
];

export default function BalancoUsina({ chave, onAbrirFatura }) {
  const [meses, setMeses] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    setMeses(null); setErro('');
    apiClient.get('/api/v1/usinas/balanco', { params: { chave }, timeout: 120000 })
      .then(({ data }) => { if (vivo) setMeses(data?.meses || VAZIO); })
      .catch((e) => { if (vivo) setErro(e?.response?.data?.error || e.message); });
    return () => { vivo = false; };
  }, [chave]);

  if (erro) return <div className="text-sm text-[var(--danger)]">Créditos mês a mês: {erro}</div>;
  if (!meses) return <div className="text-sm opacity-70">carregando os créditos mês a mês…</div>;
  const comDado = meses.some((m) => m.injetada !== null || m.saldo !== null || m.compensada !== null);
  const avisos = meses.flatMap((m) => (m.avisos || VAZIO).map((a) => ({ ...a, mes: m.mes_referencia, id: m.id_fatura })));

  return (
    <div className="rounded-lg p-3 border border-[var(--cpv2-border)] bg-[var(--cpv2-surface)]">
      <div className="text-sm font-semibold">Créditos de energia mês a mês (kWh)</div>
      {!comDado ? <div className="text-xs opacity-60 mt-1">As faturas desta usina não trazem injeção, compensação nem saldo.</div> : (
        <>
          {avisos.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs">
              {avisos.map((a, i) => (
                <li key={i}>
                  <button type="button" className="text-[var(--accent)] font-semibold" onClick={() => onAbrirFatura(a.id)} title="abrir a fatura">{mesBR(a.mes)}</button>
                  {' · '}<b>{ROTULO_CREDITO[a.tipo] || a.tipo}</b>{': '}{a.texto}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3" style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={meses} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--cpv2-border)" vertical={false} />
                <XAxis dataKey="mes_referencia" tickFormatter={mesBR} tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={kwh} width={80} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v, n) => [`${kwh(v)} kWh`, n]} labelFormatter={mesBR}
                  contentStyle={{ background: 'var(--cpv2-surface)', border: '1px solid var(--cpv2-border)', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="injetada" name="Injetada" fill={COR.injetada} isAnimationActive={false} />
                <Bar dataKey="compensada" name="Compensada na UC" fill={COR.compensada} isAnimationActive={false} />
                <Bar dataKey="enviada" name="Enviada às beneficiárias" fill={COR.enviada} isAnimationActive={false} />
                <Line dataKey="saldo" name="Saldo do mês" stroke={COR.saldo} strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 overflow-auto" style={{ maxHeight: '60vh' }}>
            <table className="w-full text-xs">
              <thead><tr className="text-right">
                <th className="p-1.5 text-left">Mês</th>
                {COLS.map(([k, rot, dica]) => <th key={k} className="p-1.5" title={dica}>{rot}</th>)}
              </tr></thead>
              <tbody>
                {[...meses].reverse().map((m) => (
                  <tr key={m.id_fatura} onClick={() => onAbrirFatura(m.id_fatura)} title="abrir a fatura"
                    className="border-t border-[var(--cpv2-border)] text-right tabular-nums cursor-pointer hover:bg-[var(--cpv2-surface-2)]">
                    <td className="p-1.5 text-left font-semibold">{mesBR(m.mes_referencia)}</td>
                    {COLS.map(([k]) => (
                      <td key={k} className="p-1.5" style={k === 'saldo_anterior' && (m.avisos || VAZIO).some((a) => a.tipo === 'salto_saldo')
                        ? { color: '#dc2626', fontWeight: 600 } : undefined}>
                        {kwh(m[k])}{k === 'injetada' && m.fonte_injetada === 'portal' ? <span title="a fatura não traz; valor do portal"> (portal)</span> : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[11px] opacity-60 mt-2">
            “—” = a fatura não traz o número. Diferença não impressa: o que falta para a conta do mês fechar; costuma ser o rateio
            às beneficiárias, que muitas distribuidoras não mostram na conta da usina.
          </div>
        </>
      )}
    </div>
  );
}
