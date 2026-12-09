// Frases reais dos chats (Assistente e chat da equipe) com o caminho esperado. Roda no CI: npm test
// Casos de 08/12/2026: o Excel do Albert Einstein virou um arquivo de 2 linhas e o "quero isso em excel"
// depois de um relatório exportou o aviso "seu pedido #84" no lugar do relatório.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehSoPedidoDeExcel, montarPedidoIA, pedidoDaResposta, respostaParaExportar } from './chatRoteamento.js';

test('"isso em excel" sem assunto usa a resposta anterior', () => {
  for (const f of [
    'me manda em excel',
    'pode gerar a planilha?',
    'manda isso em excel por favor',
    'coloca em um arquivo de excel isso aí',
    'joga isso no excel',
    'bota isso numa planilha',
    'transforma isso em excel',
    'salva essa tabela em xlsx',
    'me manda esse resultado em excel',
    'quero isso em excel',
    'consegue me passar isso em planilha?',
  ]) assert.equal(ehSoPedidoDeExcel(f), true, f);
});

test('pedido com assunto ou filtro novo vira relatório (vai para a interpretação)', () => {
  for (const f of [
    'me manda em excel os processos do Albert Einstein que estão em análise',
    'me retorna em excel só os que estão em análise',
    'excel dos processos da claro',
    'planilha dos processos da claro indeferidos',
    'relatório em excel dos processos da alloha aguardando retorno',
    '#sistema relatório em excel dos processos da Claro deferidos em 2026',
    'quantos processos o Albert Einstein tem?',
    'preciso abrir uma requisição',
    '',
  ]) assert.equal(ehSoPedidoDeExcel(f), false, f);
});

test('frase longa nunca é o atalho', () => {
  assert.equal(ehSoPedidoDeExcel(`${'me manda isso em excel '.repeat(5)}`), false);
});

test('resposta a exportar ignora o próprio aviso de planilha e mensagens curtas', () => {
  const longa = 'Resumo do Hospital Israelita Albert Einstein: 52 processos, 30 deferidos, 2 em análise e 20 indeferidos.';
  const msgs = [
    { role: 'user', content: 'resumo do einstein' },
    { role: 'assistant', content: longa },
    { role: 'user', content: 'me manda em excel' },
    { role: 'assistant', content: '📥 Pronto! Baixei a planilha com a resposta anterior (aba: Resposta). Confira a pasta de Downloads.' },
    { role: 'assistant', content: 'ok' },
  ];
  assert.equal(respostaParaExportar(msgs)?.content, longa);
  assert.equal(respostaParaExportar([]), null);
});

test('aviso de pedido aponta para o relatório do pedido', () => {
  assert.equal(pedidoDaResposta('✅ **Seu pedido #84 ficou pronto.** Abra a aba **#84** acima para ver, baixar o Excel e aprovar/rejeitar.'), '84');
  assert.equal(pedidoDaResposta('🔎 Pedido #120 é uma consulta, então não precisa de aprovação.'), '120');
  assert.equal(pedidoDaResposta('Resumo do cliente: 52 processos.'), null);
  assert.equal(pedidoDaResposta(undefined), null);
});

test('pedido para a fila leva o pedido reescrito, os filtros e o texto original', () => {
  const it = {
    pedido_reescrito: 'Relatório em Excel de todos os processos do cliente Hospital Israelita Albert Einstein com status Em análise.',
    filtros: ['status Em análise'],
  };
  assert.equal(
    montarPedidoIA(it, 'processos do Albert Einstein em análise em excel'),
    'Relatório em Excel de todos os processos do cliente Hospital Israelita Albert Einstein com status Em análise.\n'
      + 'Filtros pedidos (aplicar todos): status Em análise\n'
      + '[Texto original do usuário] processos do Albert Einstein em análise em excel',
  );
  // sem reescrita e sem filtro: fica só o texto original
  assert.equal(montarPedidoIA({}, 'excel dos processos da claro'), 'excel dos processos da claro');
  // vários filtros, separados por ;
  assert.match(montarPedidoIA({ pedido_reescrito: 'x', filtros: ['status Pendente', 'ano 2026'] }, 'y'), /aplicar todos\): status Pendente; ano 2026/);
});
