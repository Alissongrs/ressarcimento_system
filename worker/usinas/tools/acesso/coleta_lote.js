/* Fase 2 — scrape de COLETA filtrado por mês (Acesso Energia / Thopen), headless na VPS.
   Igual ao coleta_tela.js, mas só abre o modal (e captura a URL do PDF) das linhas cujo
   mês está em window.__meses[id]. Assim o 343 (Novo Colorado) abre só os 3 meses recentes,
   não os 44. Resultado em window.__res (dict por id de usina). Fim: window.__fimTudo=true.

   Antes de rodar:
     window.__alvo  = [{id, nome}, ...]           (as usinas do lote)
     window.__meses = { "<id>": ["MM/AAAA", ...] } (meses-alvo por usina)
*/
window.__res = {}; window.__prog = []; window.__fimTudo = false;
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const set = (s, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })); };
  const btnTxt = t => [...document.querySelectorAll('button')].find(b => b.offsetParent && b.innerText.trim() === t);
  const meses = window.__meses || {};
  for (const a of window.__alvo) {
    const alvoMeses = new Set(meses[String(a.id)] || []);
    const r = { id: a.id, nome: a.nome, linhas: [], erro: null };
    try {
      history.pushState({}, '', `/page/crm/usinas/${a.id}/edit`); dispatchEvent(new PopStateEvent('popstate'));
      let ok = false; for (let k = 0; k < 40 && !ok; k++) { await sleep(250); ok = document.body.innerText.includes('Alterar Usina - ' + a.nome); }
      if (!ok) throw new Error('página não abriu');
      const bl = btnTxt('Lançamento da energia gerada'); if (!bl) throw new Error('sem aba lançamentos'); bl.click(); await sleep(2500);
      const pg = [...document.querySelectorAll('select')].find(s => [...s.options].map(o => o.value).join(',') === '5,10,25,50'); if (pg) { set(pg, '50'); await sleep(1500); }
      const n = document.querySelectorAll('table tbody tr').length;
      for (let i = 0; i < n; i++) {
        const tr = document.querySelectorAll('table tbody tr')[i]; if (!tr) break;
        const cel = [...tr.cells].map(c => c.innerText.trim());
        if (cel.length < 5) continue;
        const mes = cel[0];
        if (alvoMeses.size && !alvoMeses.has(mes)) continue;   // só os meses-alvo
        const kb = tr.querySelector('td:last-child button'); if (!kb) { r.linhas.push({ cel, url: null, obs: 'sem menu' }); continue; }
        kb.click(); await sleep(600);
        const item = [...document.querySelectorAll('li,button,a,[role=menuitem],div')].filter(e => e.children.length < 3 && /^\s*Visualizar fatura de energia\s*$/i.test(e.innerText) && e.offsetParent).pop();
        if (!item) { r.linhas.push({ cel, url: null, obs: 'sem opcao' }); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.click(); await sleep(400); continue; }
        const antes = new Set([...document.querySelectorAll('iframe')].map(f => f.src));
        item.click();
        let url = null; for (let k = 0; k < 28 && !url; k++) { await sleep(250); url = [...document.querySelectorAll('iframe')].map(f => f.src).find(s => s && s.includes('.pdf') && !antes.has(s)) || null; }
        r.linhas.push({ cel, url, obs: url ? null : 'sem pdf no modal' });
        const fe = [...document.querySelectorAll('button')].find(b => /^\s*.?\s*Fechar\s*$/.test(b.innerText) && b.offsetParent); if (fe) fe.click(); await sleep(600);
      }
    } catch (e) { r.erro = String(e); }
    window.__res[a.id] = r; window.__prog.push(a.id + ':' + r.linhas.length + (r.erro ? ' ERRO' : ''));
  }
  window.__fimTudo = true;
})(); 'iniciado';
