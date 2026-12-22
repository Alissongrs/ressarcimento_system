import test from 'node:test';
import assert from 'node:assert/strict';
import { ehLink, faturasDoResultado, tabelaMD, textoDasFaturas } from './tabelaMD.js';

const FATURAS = `🧾 Encontrei 1 fatura da unidade 123. Não encontrei 08/2026.

| Unidade | Mês de referência | Fatura (PDF) | Vencimento | Valor da fatura (R$) |
|---|---|---|---|---|
| 123 | 10/2026 | https://drive.google.com/file/d/abc/view | 15/11/2026 | 1.234,56 |
| 123 | 09/2026 | PDF ainda não publicado | 15/10/2026 |  |`;

test('entrega de faturas vira lista com link', () => {
  const l = faturasDoResultado(FATURAS);
  assert.equal(l.length, 2);
  assert.equal(l[0].link, 'https://drive.google.com/file/d/abc/view');
  assert.equal(l[1].link, null);
  const t = textoDasFaturas(FATURAS);
  assert.match(t, /Não encontrei 08\/2026/);
  assert.match(t, /\[abrir o PDF\]\(https:\/\/drive/);
  assert.match(t, /PDF ainda não publicado/);
});

test('relatório de processos não é tratado como fatura', () => {
  const r = '📊 3 processos\n\n| Nº do Processo | Cliente |\n|---|---|\n| PR-1 | CLARO |';
  assert.equal(faturasDoResultado(r), null);
  assert.equal(textoDasFaturas(r), null);
  assert.equal(tabelaMD(r).rows.length, 1);
});

test('só http vira link', () => {
  assert.ok(ehLink('https://a.b/c'));
  assert.ok(!ehLink('javascript:alert(1)'));
  assert.ok(!ehLink('https://a.b/"onmouseover=x'));
  assert.ok(!ehLink('PDF ainda não publicado'));
});
