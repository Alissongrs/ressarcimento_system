import test from 'node:test';
import assert from 'node:assert/strict';
import { agruparPorUC, ordenarGrupos, passaFiltros, corDaNota, periodosDosMeses } from './gruposUC.js';

const v = (a) => a.v || 0;
const L = [
  { id: 1, uc: '10', cod_empresa: 4, mes_referencia: '2025-01', v: 100, fichas: ['F02'], desvio_pct: 110 },
  { id: 2, uc: '10', cod_empresa: 4, mes_referencia: '2025-03', v: 300, fichas: ['F01', 'F02'], desvio_pct: 90 },
  { id: 3, uc: '10', cod_empresa: 9, mes_referencia: '2025-02', v: 50, fichas: ['F05'] },
  { id: 4, uc: '', cod_empresa: 4, v: 1 }, { id: 5, uc: '', cod_empresa: 4, v: 2 },
];

test('agrupa por empresa + UC, soma os meses e abre o de maior valor', () => {
  const g = agruparPorUC(L, v);
  assert.equal(g.length, 4); // UC vazia não junta faturas de unidades desconhecidas
  assert.deepEqual([g[0].n, g[0].valor, g[0].rep.id, g[0].mesIni, g[0].mesFim, g[0].desvio], [2, 400, 2, '2025-01', '2025-03', 110]);
  assert.deepEqual(g[0].fichas, ['F01', 'F02']);
  assert.equal(agruparPorUC(L, v, false).length, 5);
});

test('ordena nos dois sentidos', () => {
  const g = agruparPorUC(L, v);
  assert.equal(ordenarGrupos(g, { col: 'valor', dir: 'desc' })[0].valor, 400);
  assert.equal(ordenarGrupos(g, { col: 'valor', dir: 'asc' })[0].valor, 1);
  assert.equal(ordenarGrupos(g, { col: 'mes', dir: 'desc' })[0].mesFim, '2025-03');
});

test('filtros vazios não escondem nada; período inclui as pontas', () => {
  const nada = { de: '', ate: '', valorMin: '', valorMax: '', desvioMin: '', segmento: 'todos' };
  assert.ok(L.every((a) => passaFiltros(a, nada, v(a))));
  assert.ok(passaFiltros(L[0], { ...nada, de: '2025-01', ate: '2025-01' }, 100));
  assert.ok(!passaFiltros(L[3], { ...nada, de: '2025-01' }, 1));
  assert.ok(!passaFiltros(L[0], { ...nada, valorMin: '101' }, 100));
  assert.ok(passaFiltros({ segmentos: ['gd', 'grupo_a'] }, { ...nada, segmento: 'grupo_a' }, 0));
  assert.ok(!passaFiltros({ segmentos: ['gd'] }, { ...nada, segmento: 'demais' }, 0));
});

test('cor da nota e períodos da requisição', () => {
  assert.equal(corDaNota('VERDADEIRO - conferido'), 'ouro');
  assert.equal(corDaNota('DENTRO DA RESOLUCAO (REN 1000)'), 'azul');
  assert.equal(corDaNota('FALSO - conferido'), '');
  assert.deepEqual(periodosDosMeses(['2025-03', '2025-01-01', '2025-03', '']), [{ mes: '01', ano: '2025' }, { mes: '03', ano: '2025' }]);
});
