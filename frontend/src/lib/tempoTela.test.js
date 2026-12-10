import { test } from 'node:test';
import assert from 'node:assert/strict';
import { _fila, _limpar, configurarEnvio, descarregar, medirTela } from './tempoTela.js';

test('mede e normaliza o nome da tela e da aba', () => {
  _limpar();
  let t = 1000;
  const fim = medirTela('Auditoria de Faturas', 'Água', () => t);
  t = 1850.4;
  fim();
  fim(); // segunda chamada não conta
  assert.deepEqual(_fila(), [{ tela: 'auditoria_de_faturas', aba: 'agua', ms: 850, ok: true }]);
  _limpar();
});

test('fim(false) marca falha', () => {
  _limpar();
  medirTela('auditoria', 'energia', () => 0)(false);
  assert.equal(_fila()[0].ok, false);
  _limpar();
});

test('envia em lotes de até 50 e esvazia a fila', () => {
  _limpar();
  const lotes = [];
  configurarEnvio((m) => { lotes.push(m.length); return Promise.resolve(); });
  for (let i = 0; i < 120; i++) medirTela('auditoria', 'agua', () => 0)();
  descarregar();
  assert.deepEqual(lotes, [50, 50, 20]);
  assert.equal(_fila().length, 0);
  _limpar();
});

test('erro no envio não quebra', () => {
  _limpar();
  configurarEnvio(() => { throw new Error('rede'); });
  medirTela('auditoria', 'agua', () => 0)();
  assert.doesNotThrow(() => descarregar());
  _limpar();
});
