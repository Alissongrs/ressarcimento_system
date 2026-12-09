import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POR_PAGINA, paginar } from './paginacao.js';

const lista = Array.from({ length: 95 }, (_, i) => i + 1);

test('30 por página', () => {
  assert.equal(POR_PAGINA, 30);
  const p1 = paginar(lista, 1);
  assert.deepEqual([p1.itens[0], p1.itens.at(-1), p1.itens.length], [1, 30, 30]);
  assert.equal(p1.totalPaginas, 4);
  const p4 = paginar(lista, 4);
  assert.deepEqual(p4.itens, [91, 92, 93, 94, 95]);
  assert.deepEqual([p4.inicio, p4.fim, p4.total], [90, 95, 95]);
});

test('página fora do intervalo é ajustada', () => {
  assert.equal(paginar(lista, 99).pagina, 4);
  assert.equal(paginar(lista, 0).pagina, 1);
  assert.equal(paginar(lista, 'x').pagina, 1);
});

test('lista vazia ou ausente', () => {
  const v = paginar([], 3);
  assert.deepEqual([v.itens.length, v.pagina, v.totalPaginas, v.total], [0, 1, 1, 0]);
  assert.equal(paginar(null, 1).total, 0);
});

test('a busca filtra a lista inteira antes de paginar', () => {
  // item da "página 3" aparece na página 1 depois de filtrar
  const filtrada = lista.filter((n) => n === 75);
  assert.deepEqual(paginar(filtrada, 1).itens, [75]);
});
