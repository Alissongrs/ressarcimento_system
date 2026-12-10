// src/pages/tarefas/CartaoTemposTelas.jsx
// Cartão "Telas mais lentas" da tela Tarefas do sistema (só aprovador): quanto cada tela/aba levou para
// carregar no navegador de quem usa (GET /tempos-telas/resumo). Medido por src/lib/tempoTela.js (09/12/2026).
import React, { useCallback, useEffect, useState } from 'react';
import { Gauge, Loader2, RefreshCw } from 'lucide-react';
import api from '../../services/apiClient.js';

const card = { borderColor: 'var(--border)', background: 'var(--card)' };
const NOMES = {
  auditoria: 'Auditoria de Faturas',
  aprovados: 'Apontamentos',
  auditados: 'Energia (visão antiga)',
  energia: 'Energia',
  acer: 'Acer',
  acer_antiga: 'Acer (visão antiga)',
  agua: 'Água',
  usinas: 'Usinas',
  inconclusivos: 'Inconclusivos',
  rejeitados: 'Rejeitados',
};
const seg = (ms) => (ms >= 60000 ? `${(ms / 60000).toFixed(1).replace('.', ',')} min` : `${(ms / 1000).toFixed(1).replace('.', ',')} s`);
const cor = (ms) => (ms >= 15000 ? '#dc2626' : ms >= 5000 ? '#b45309' : '#059669');
const PERIODOS = [1, 7, 30];

export default function CartaoTemposTelas() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [dias, setDias] = useState(7);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('');
    try {
      const { data } = await api.get('/tempos-telas/resumo', { params: { dias } });
      setDados(data);
    } catch (e) {
      setErro(e?.response?.data?.error || 'Não foi possível ler os tempos das telas.');
    } finally { setCarregando(false); }
  }, [dias]);
  useEffect(() => { carregar(); }, [carregar]);

  const telas = dados?.telas || [];
  return (
    <div className="rounded-lg border p-4 flex flex-col gap-3" style={card}>
      <div className="flex items-start gap-3">
        <Gauge className="w-5 h-5 mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Telas mais lentas</div>
          <div className="text-sm opacity-70">
            Quanto cada aba levou para carregar no navegador de quem usa. &quot;Normal&quot; é a mediana (metade das vezes foi mais
            rápido que isso); &quot;nas piores&quot; é o tempo que 1 em cada 10 aberturas passou.
          </div>
        </div>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="px-2 py-1.5 rounded border text-sm"
          style={{ borderColor: 'var(--border)', background: 'var(--card)' }}>
          {PERIODOS.map((d) => <option key={d} value={d}>{d === 1 ? 'último dia' : `últimos ${d} dias`}</option>)}
        </select>
        <button type="button" onClick={carregar} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-sm"
          style={{ borderColor: 'var(--border)' }} disabled={carregando} title="Atualizar">
          {carregando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </button>
      </div>

      {erro && <div className="rounded border px-3 py-2 text-sm" style={{ borderColor: '#dc2626', color: '#dc2626' }}>{erro}</div>}
      {dados && !telas.length && <div className="text-sm opacity-70">Ainda não há medições neste período.</div>}

      {telas.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="text-left opacity-70">
                <th className="px-2 py-1">Tela</th>
                <th className="px-2 py-1">Aba</th>
                <th className="px-2 py-1 text-right">Aberturas</th>
                <th className="px-2 py-1 text-right">Normal</th>
                <th className="px-2 py-1 text-right">Nas piores</th>
                <th className="px-2 py-1 text-right">Mais lenta</th>
                <th className="px-2 py-1 text-right">Com erro</th>
              </tr>
            </thead>
            <tbody>
              {telas.map((t) => (
                <tr key={`${t.tela}|${t.aba}`} className="border-t" style={{ borderColor: 'var(--border)' }}>
                  <td className="px-2 py-1">{NOMES[t.tela] || t.tela}</td>
                  <td className="px-2 py-1">{NOMES[t.aba] || t.aba || '—'}</td>
                  <td className="px-2 py-1 text-right" style={{ fontVariantNumeric: 'tabular-nums' }}>{t.vezes.toLocaleString('pt-BR')}</td>
                  <td className="px-2 py-1 text-right" style={{ fontVariantNumeric: 'tabular-nums', color: cor(t.mediana_ms) }}>{seg(t.mediana_ms)}</td>
                  <td className="px-2 py-1 text-right font-semibold" style={{ fontVariantNumeric: 'tabular-nums', color: cor(t.p90_ms) }}>{seg(t.p90_ms)}</td>
                  <td className="px-2 py-1 text-right" style={{ fontVariantNumeric: 'tabular-nums' }}>{seg(t.max_ms)}</td>
                  <td className="px-2 py-1 text-right" style={{ color: t.falhas ? '#dc2626' : undefined }}>{t.falhas || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
