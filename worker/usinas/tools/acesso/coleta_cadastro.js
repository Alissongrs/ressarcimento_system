/* Cadastro das usinas (Acesso Energia / Thopen) — scrape headless na VPS, SÓ LEITURA.
   Para cada usina do alvo, abre /page/crm/usinas/{id}/edit e lê:
     - aba "Informações da usina": campos de cadastro + datas (COD, Usina Full, Obra de Rede, ...)
     - aba "Anexos": lista de documentos (nome, tipo, data de upload), paginando todas as páginas.
   Resultado em window.__res (dict por id). Fim: window.__fimTudo=true.

   Antes de rodar:  window.__alvo = [{id, nome}, ...]   (nome = DM_USINAS.nome, p/ casar o header)
*/
window.__res = {}; window.__prog = []; window.__fimTudo = false;
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm  = s => (s || '').replace(/\s+/g, ' ').trim();
  const clean = s => norm(s).replace(/\*+$/, '').trim();          // tira asterisco de obrigatório

  // valor de um campo pelo rótulo: 1º controle do container (input vazio é retornado como "")
  function campo(rotulo) {
    const alvo = clean(rotulo);
    const labels = [...document.querySelectorAll('label')].filter(e => clean(e.textContent) === alvo);
    for (const el of labels) {
      let box = el.parentElement;
      for (let up = 0; up < 4 && box; up++) {
        const inp = box.querySelector('input:not([type=checkbox]), textarea');
        const sel = box.querySelector('select');
        const combo = box.querySelector('[class*=singleValue], [class*=single-value], [role=combobox]');
        if (inp) return norm(inp.value);
        if (sel) { const o = sel.options[sel.selectedIndex]; return norm(o ? o.text : sel.value); }
        if (combo && norm(combo.textContent) !== alvo) return norm(combo.textContent);
        box = box.parentElement;
      }
    }
    return null;
  }

  const ROT = ['Num. UC/UG','Usina (UC/UG) - Apelido','Empresa (CNPJ)','Finalidade da Usina','Fonte de Geração',
    'MWp','Geração Estimada Mensal (kWh)','Cidade','UF','Situação da Usina','Conectada','Usina construída',
    'COD Pré DD','COD','COD Atual','Data Usina Full','Data Handover','Data Closing','Data construção',
    'Data Obra de Rede','Data Início automatização'];

  const btnTxt = t => [...document.querySelectorAll('button, a, div, span, li')]
    .find(b => b.offsetParent && norm(b.textContent) === t);

  function lerCampos() {
    const c = {}; ROT.forEach(r => c[clean(r)] = campo(r));
    c['_obra_realizada'] = [...document.querySelectorAll('input[type=checkbox]')].some(x => x.checked);
    return c;
  }

  async function lerAnexos() {
    const aba = btnTxt('Anexos'); if (aba) aba.click(); await sleep(1500);
    const out = []; const vistos = new Set();
    for (let pg = 0; pg < 12; pg++) {
      for (const tr of [...document.querySelectorAll('table tbody tr')]) {
        const cel = [...tr.cells].map(x => norm(x.innerText));
        if (cel.length < 3) continue;
        const k = cel[0] + '|' + (cel[2] || '');
        if (vistos.has(k)) continue; vistos.add(k);
        const a = tr.querySelector('a[href]');
        out.push({ nome: cel[0], tipo: cel[1], data: cel[2], url: a ? a.href : null });
      }
      const prox = [...document.querySelectorAll('button, a')]
        .find(b => b.offsetParent && /^Próxima$/i.test(norm(b.textContent)) && !b.disabled);
      if (!prox) break; prox.click(); await sleep(1200);
    }
    return out;
  }

  for (const a of window.__alvo) {
    const r = { id: a.id, nome: a.nome, campos: null, anexos: [], erro: null };
    try {
      history.pushState({}, '', `/page/crm/usinas/${a.id}/edit`);
      dispatchEvent(new PopStateEvent('popstate'));
      // espera o form abrir (header "Alterar Usina -") e os valores carregarem (fetch /api/usina)
      let ok = false;
      for (let k = 0; k < 48 && !ok; k++) {
        await sleep(250);
        ok = /Alterar Usina -/.test(document.body.innerText) &&
             [...document.querySelectorAll('label')].some(e => clean(e.textContent) === 'Situação da Usina');
      }
      if (!ok) throw new Error('página não abriu');
      await sleep(2500);                       // deixa o /api/usina popular os campos
      r.campos = lerCampos();
      r.anexos = await lerAnexos();
    } catch (e) { r.erro = String(e); }
    window.__res[a.id] = r;
    window.__prog.push(a.id + ':' + (r.campos ? 'ok' : 'ERRO') + '/' + r.anexos.length + 'anx');
  }
  window.__fimTudo = true;
})(); 'iniciado';
