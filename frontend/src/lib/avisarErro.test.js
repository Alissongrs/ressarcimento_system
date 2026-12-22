import test from 'node:test';
import assert from 'node:assert/strict';
import { avisarErro, motivoDaFalha } from './avisarErro.js';

test('usa a mensagem do servidor quando ela existe', () => {
  assert.equal(motivoDaFalha({ response: { status: 422, data: { error: 'Etapa inválida' } } }), 'Etapa inválida');
  assert.equal(motivoDaFalha({ response: { status: 409, data: { error: { message: 'Já movido' } } } }), 'Já movido');
  assert.equal(motivoDaFalha({ response: { status: 502 } }), 'erro no servidor');
  assert.equal(motivoDaFalha({ code: 'ERR_NETWORK' }), 'sem conexão com o servidor');
});

test('não repete o mesmo aviso, nem avisa cancelamento ou sessão expirada', () => {
  const vistos = [];
  globalThis.window = { dispatchEvent: (ev) => vistos.push(ev.detail.text) };
  assert.equal(avisarErro('Falhou A', { code: 'ERR_NETWORK' }, 1000), true);
  assert.equal(avisarErro('Falhou A', { code: 'ERR_NETWORK' }, 2000), false);
  assert.equal(avisarErro('Falhou A', { code: 'ERR_NETWORK' }, 20000), true);
  assert.equal(avisarErro('Falhou B', { name: 'CanceledError' }, 1000), false);
  assert.equal(avisarErro('Falhou C', { response: { status: 401 } }, 1000), false);
  assert.deepEqual(vistos, ['Falhou A (sem conexão com o servidor)', 'Falhou A (sem conexão com o servidor)']);
  delete globalThis.window;
});
