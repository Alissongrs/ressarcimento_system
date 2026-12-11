/* Estágio 1 — scrape LEVE de detecção (Acesso Energia / Thopen).
   Roda no console do Thopen JÁ LOGADO. Lê, por usina, a tabela "Lançamento da
   energia gerada" (só os meses/cliente — NÃO abre o modal do PDF, então é rápido
   e não deixa janelas presas). Resultado em window.__snap (formato que o
   detectar.py diff consome).

   Antes: window.__alvo = <conteúdo de deteccao/alvo.json>  (as usinas conhecidas).
   Opcional p/ pegar usina nova: também rode a fase GRID (ver detectar_grid.js).

   Acompanhe: window.__prog  (progresso)   window.__fimSnap (true no fim)
   Pegue o resultado: copy(JSON.stringify(window.__snap))  → cole num arquivo e rode
   python -I -X utf8 detectar.py diff <arquivo>.json
*/
window.__snap = []; window.__prog = []; window.__fimSnap = false;
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const set = (s, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })); };
  const btnTxt = t => [...document.querySelectorAll('button')].find(b => b.offsetParent && b.innerText.trim() === t);
  for (const a of window.__alvo) {
    const r = { id: a.id, nome: a.nome, distribuidora: a.distribuidora || null, uf: a.uf, ug: a.ug, linhas: [], erro: null };
    try {
      history.pushState({}, '', `/page/crm/usinas/${a.id}/edit`); dispatchEvent(new PopStateEvent('popstate'));
      let ok = false; for (let k = 0; k < 40 && !ok; k++) { await sleep(250); ok = document.body.innerText.includes('Alterar Usina - ' + a.nome); }
      if (!ok) throw new Error('página não abriu');
      const bl = btnTxt('Lançamento da energia gerada'); if (!bl) throw new Error('sem aba lançamentos'); bl.click(); await sleep(2000);
      const pg = [...document.querySelectorAll('select')].find(s => [...s.options].map(o => o.value).join(',') === '5,10,25,50'); if (pg) { set(pg, '50'); await sleep(1200); }
      const trs = document.querySelectorAll('table tbody tr');
      for (const tr of trs) {
        const cel = [...tr.cells].map(c => c.innerText.trim());
        if (cel.length < 2) continue;
        r.linhas.push({ cel, url: null });   // detecção só precisa do mês (cel[0]); URL vem depois, só p/ as novas
      }
    } catch (e) { r.erro = String(e); }
    window.__snap.push(r); window.__prog.push(a.id + ':' + r.linhas.length + (r.erro ? ' ERRO:' + r.erro : ''));
  }
  window.__fimSnap = true;
})(); 'iniciado';
