// src/pages/tarefas/CartaoInterpretacoesChat.jsx
// Cartão "Interpretações do chat" da tela Tarefas do sistema (só admin): o que a camada OpenAI entendeu de cada
// frase dos dois chats (GET /chat/interpretacoes). Serve para achar frase que caiu no caminho errado e acrescentá-la
// ao teste frontend/src/lib/chatRoteamento.test.js.
import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Loader2, RefreshCw } from 'lucide-react';
import api from '../../services/apiClient.js';

const card = { borderColor: 'var(--border)', background: 'var(--card)' };
const fmt = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const INTENCAO = {
  abrir_requisicao: 'abrir requisição',
  consulta_processo: 'consulta de processo',
  resumo_cliente: 'resumo do cliente',
  tempo_medio: 'tempo médio',
  relatorio: 'relatório',
  alteracao: 'alteração',
  pergunta: 'pergunta',
  saudacao: 'saudação',
  outro: 'outro',
};
const FILTROS = [
  { v: '', rot: 'Todas' },
  { v: 'atencao', rot: 'Precisam de atenção' },
  { v: 'relatorio', rot: 'Relatórios' },
];
const precisaAtencao = (i) => !i.ok || i.precisa_esclarecer || i.intencao === 'outro';
const filtrosTexto = (j) => { try { const a = JSON.parse(j || '[]'); return Array.isArray(a) ? a.join('; ') : ''; } catch { return ''; } };

export default function CartaoInterpretacoesChat() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [filtro, setFiltro] = useState('atencao');

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('');
    try {
      const { data } = await api.get('/chat/interpretacoes', { params: { limite: 300 } });
      setDados(data);
    } catch (e) {
      setErro(e?.response?.data?.error || 'Não foi possível listar as interpretações.');
    } finally { setCarregando(false); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const itens = dados?.itens || [];
  const atencao = itens.filter(precisaAtencao).length;
  const visiveis = itens.filter((i) => (filtro === 'atencao' ? precisaAtencao(i) : filtro ? i.intencao === filtro : true));
  return (
    <div className="rounded-lg border p-4 flex flex-col gap-3" style={card}>
      <div className="flex items-start gap-3">
        <Brain className="w-5 h-5 mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Interpretações do chat</div>
          <div className="text-sm opacity-70">
            O que a IA entendeu das últimas 300 frases dos dois chats. &quot;Precisam de atenção&quot;: a IA falhou, pediu esclarecimento
            ou não reconheceu o pedido — boas candidatas para virar teste.
          </div>
        </div>
        <button type="button" onClick={carregar} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-sm" style={{ borderColor: 'var(--border)' }} disabled={carregando}>
          {carregando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </button>
      </div>

      {erro && <div className="rounded border px-3 py-2 text-sm" style={{ borderColor: '#dc2626', color: '#dc2626' }}>{erro}</div>}

      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-2xl font-semibold" style={{ fontVariantNumeric: 'tabular-nums', color: atencao ? '#b45309' : '#059669' }}>{dados ? atencao : '…'}</span>
        <span className="text-sm opacity-70">de {itens.length} precisam de atenção</span>
        {itens.length > 0 && (
          <button type="button" onClick={() => setAberto((v) => !v)} className="px-3 py-1.5 rounded border text-sm" style={{ borderColor: 'var(--border)' }}>
            {aberto ? 'Esconder lista' : 'Ver lista'}
          </button>
        )}
        {aberto && (
          <select value={filtro} onChange={(e) => setFiltro(e.target.value)} className="px-2 py-1.5 rounded border text-sm" style={{ borderColor: 'var(--border)', background: 'var(--card)' }}>
            {FILTROS.map((f) => <option key={f.v} value={f.v}>{f.rot}</option>)}
          </select>
        )}
      </div>

      {aberto && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="text-left opacity-70">
                <th className="px-2 py-1">Quando</th>
                <th className="px-2 py-1">Quem</th>
                <th className="px-2 py-1">Chat</th>
                <th className="px-2 py-1">Frase</th>
                <th className="px-2 py-1">Entendeu</th>
                <th className="px-2 py-1">Pedido reescrito / filtros</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((i) => (
                <tr key={i.id} className="border-t align-top" style={{ borderColor: 'var(--border)' }}>
                  <td className="px-2 py-1 whitespace-nowrap">{fmt(i.criado_em)}</td>
                  <td className="px-2 py-1">{i.usuario || '—'}</td>
                  <td className="px-2 py-1">{i.modo === 'equipe' ? 'equipe' : 'assistente'}</td>
                  <td className="px-2 py-1" style={{ maxWidth: 360 }}>{i.mensagem}</td>
                  <td className="px-2 py-1 whitespace-nowrap" style={{ color: precisaAtencao(i) ? '#b45309' : undefined }}>
                    {!i.ok ? `falhou${i.erro ? `: ${i.erro.slice(0, 60)}` : ''}` : i.precisa_esclarecer ? 'pediu esclarecimento' : (INTENCAO[i.intencao] || i.intencao)}
                  </td>
                  <td className="px-2 py-1" style={{ maxWidth: 420 }}>
                    {i.pedido_reescrito}
                    {filtrosTexto(i.filtros_json) && <div className="opacity-70">Filtros: {filtrosTexto(i.filtros_json)}</div>}
                  </td>
                </tr>
              ))}
              {!visiveis.length && <tr><td colSpan={6} className="px-2 py-2 opacity-70">Nada neste filtro.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
