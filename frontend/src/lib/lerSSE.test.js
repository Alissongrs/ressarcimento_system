import test from 'node:test';
import assert from 'node:assert/strict';
import { criarLeitorSSE } from './lerSSE.js';

test('eventos cortados no meio são remontados', () => {
  const ev = [];
  const ler = criarLeitorSSE((t, d) => ev.push([t, d]));
  ler('event: del');
  ler('ta\ndata: {"t":"Ol');
  assert.equal(ev.length, 0);
  ler('á"}\n\nevent: fim\ndata: {"answer":"Olá"}\n\nevent: x');
  assert.deepEqual(ev, [['delta', '{"t":"Olá"}'], ['fim', '{"answer":"Olá"}']]);
});
