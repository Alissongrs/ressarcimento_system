// src/pages/tarefas/CartaoPedidosParados.jsx
// Cartão "Pedidos do chat" da tela Tarefas do sistema (só admin): pedidos parados há mais de 24h, com erro ou
// reprovados pelo solicitante nos últimos 30 dias (GET /solicitacoes/paradas). Os pedidos 40, 82 e 83 ficaram
// semanas em "preciso confirmar" sem ninguém ver — esta lista existe para isso não se repetir. Uma rotina
// confere todo dia às 07:00 e avisa os administradores na tela.
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, MessageSquareWarning, RefreshCw } from 'lucide-react';
import api from '../../services/apiClient.js';

const card = { borderColor: 'var(--border)', background: 'var(--card)' };
const fmt = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const MOTIVO = {
  parado: { rot: 'parado', cor: '#d97706' },
  erro: { rot: 'erro', cor: '#dc2626' },
  reprovado: { rot: 'reprovado', cor: '#7c3aed' },
};
const STATUS = {
  pendente: 'aguardando aprovação',
  aprovado: 'na fila',
  executando: 'executando',
  revisao: 'em análise manual',
  preciso_confirmar: 'esperando o solicitante confirmar',
  erro: 'erro',
  executado: 'executado',
};
const tempo = (h) => (h >= 48 ? `${Math.floor(h / 24)} dias` : `${h} h`);

export default function CartaoPedidosParados() {
  const [dados, setDados] = useState(null); // { total, resumo, itens }
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [aberto, setAberto] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('');
    try {
      const { data } = await api.get('/solicitacoes/paradas');
      setDados(data);
    } catch (e) {
      setErro(e?.response?.data?.error || 'Não foi possível listar os pedidos parados.');
    } finally { setCarregando(false); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const total = dados?.total ?? 0;
  return (
    <div className="rounded-lg border p-4 flex flex-col gap-3" style={card}>
      <div className="flex items-start gap-3">
        <MessageSquareWarning className="w-5 h-5 mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Pedidos do chat</div>
          <div className="text-sm opacity-70">
            Pedidos que não terminaram há mais de 24h, que deram erro ou que o solicitante marcou como errados (últimos 30 dias).
            Uma rotina confere todo dia às 07:00 e avisa os administradores.
          </div>
        </div>
        <button type="button" onClick={carregar} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-sm" style={{ borderColor: 'var(--border)' }} disabled={carregando}>
          {carregando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </button>
      </div>

      {erro && <div className="rounded border px-3 py-2 text-sm" style={{ borderColor: '#dc2626', color: '#dc2626' }}>{erro}</div>}

      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-2xl font-semibold" style={{ fontVariantNumeric: 'tabular-nums', color: total ? '#b45309' : '#059669' }}>{dados ? total : '…'}</span>
        <span className="text-sm opacity-70">{total ? dados.resumo : 'nenhum pedido precisando de atenção'}</span>
        {total > 0 && (
          <button type="button" onClick={() => setAberto((v) => !v)} className="px-3 py-1.5 rounded border text-sm" style={{ borderColor: 'var(--border)' }}>
            {aberto ? 'Esconder lista' : 'Ver lista'}
          </button>
        )}
      </div>

      {aberto && total > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="text-left opacity-70">
                <th className="px-2 py-1">#</th>
                <th className="px-2 py-1">Motivo</th>
                <th className="px-2 py-1">Situação</th>
                <th className="px-2 py-1">Quem pediu</th>
                <th className="px-2 py-1">Pedido</th>
                <th className="px-2 py-1">Criado em</th>
                <th className="px-2 py-1">Há</th>
              </tr>
            </thead>
            <tbody>
              {dados.itens.map((s) => {
                const m = MOTIVO[s.motivo] || { rot: s.motivo, cor: '#6b7280' };
                return (
                  <tr key={s.id} className="border-t align-top" style={{ borderColor: 'var(--border)' }}>
                    <td className="px-2 py-1" style={{ fontVariantNumeric: 'tabular-nums' }}>{s.id}</td>
                    <td className="px-2 py-1">
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium" style={{ background: `color-mix(in srgb, ${m.cor} 15%, transparent)`, color: m.cor }}>{m.rot}</span>
                    </td>
                    <td className="px-2 py-1">{STATUS[s.status] || s.status}</td>
                    <td className="px-2 py-1">{s.usuario || '—'}</td>
                    <td className="px-2 py-1" style={{ maxWidth: 480 }}>{s.mensagem}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{fmt(s.criado_em)}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{tempo(s.horas)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
