"""Estágio 1 — runner headless do VPS (Acesso Energia / Thopen).

Roda sozinho (cron/Ofelia) no servidor do SURE:
  1. abre o Chromium headless (Playwright) e loga no Thopen (usuário/senha via env);
  2. lista as usinas (grid GD > Usinas) e lê os lançamentos de cada uma (só meses — scrape leve);
  3. monta o snapshot e chama detectar.py diff --db (compara com o banco, só leitura);
  4. deixa o relatório datado em deteccao/ e devolve exit 10 se houver novidade.

NÃO baixa PDF, NÃO extrai, NÃO grava fatura. Só detecta e relata. Os estágios 2 e 3
(coleta+extração, SEFAZ) consomem o relatório depois.

Env obrigatórias:
  THOPEN_USER, THOPEN_PASS
Env opcionais:
  THOPEN_URL   (default https://rzk.acessoenergia.com.br)
  HEADLESS     (default '1'; use '0' p/ depurar com janela)

Config de seletores de LOGIN no bloco CFG abaixo — o ponto a confirmar num dry-run
com HEADLESS=0 (o formulário de login não é visível enquanto há sessão ativa).

NOTA DE ESCOPO (descoberto 11/12/2026): o grid GD > Usinas do portal lista TODAS as
usinas da plataforma (todos os clientes), sem filtro de empresa. Logo, "usina nova
NOSSA" não é derivável do portal — "nossas" é o conjunto curado em DM_USINAS. Este
runner itera as nossas usinas (DM_USINAS) e detecta FATURAS novas. A entrada de uma
usina nova continua sendo curadoria (fluxo coleta_tela.js/incluir_coleta.py).

A lógica de lançamentos reusa detectar_tela.js (seletores já provados em produção).
"""
import json
import os
import subprocess
import sys
from datetime import datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
SAIDA = os.path.join(AQUI, 'deteccao')

# Com `python -I` (modo isolado) o diretório do script NÃO é prepended ao sys.path
# (e -I implica -E, que ignora PYTHONPATH). Insere o próprio diretório — confiável,
# é o nosso — pra garantir o import dos módulos irmãos (detectar.py).
if AQUI not in sys.path:
    sys.path.insert(0, AQUI)

CFG = {
    'url': os.environ.get('THOPEN_URL', 'https://rzk.acessoenergia.com.br').rstrip('/'),
    # --- LOGIN (seletores confirmados na tela real 11/12/2026) ---
    'login_path': '/auth/login',
    'sel_user': '#email',
    'sel_pass': '#password',
    'sel_submit': 'button:has-text("Acessar")',   # botão é type=button; seleciona por texto
    'login_fail_url': '/auth/login',               # se continuar aqui após submeter = login falhou
}


def carregar_js(nome):
    return open(os.path.join(AQUI, nome), encoding='utf-8').read()


def nossas_usinas():
    """As usinas que acompanhamos, de DM_USINAS (banco do SURE). Só SELECT."""
    import detectar  # reusa a conexão/schema
    pref, usinas, _ = detectar.conhecidos_db()
    return [{'id': u['id_usina'], 'nome': u['nome'], 'distribuidora': u.get('distribuidora'),
             'uf': u.get('uf'), 'ug': u.get('ug')} for u in usinas.values()]


def scrape(playwright):
    user, senha = os.environ.get('THOPEN_USER'), os.environ.get('THOPEN_PASS')
    if not user or not senha:
        raise SystemExit('faltam THOPEN_USER / THOPEN_PASS no ambiente')
    headless = os.environ.get('HEADLESS', '1') != '0'
    browser = playwright.chromium.launch(headless=headless)
    ctx = browser.new_context()
    page = ctx.new_page()
    page.set_default_timeout(45000)

    # 1) LOGIN
    page.goto(CFG['url'] + CFG['login_path'])
    page.fill(CFG['sel_user'], user)
    page.fill(CFG['sel_pass'], senha)
    page.click(CFG['sel_submit'])
    # sucesso = sai da página de login
    try:
        page.wait_for_url(lambda u: CFG['login_fail_url'] not in u, timeout=30000)
    except Exception:
        pass
    page.wait_for_load_state('networkidle')
    if CFG['login_fail_url'] in page.url:
        raise SystemExit('login falhou (continuou em %s — confira THOPEN_USER/THOPEN_PASS)' % CFG['login_fail_url'])

    # 2) NOSSAS usinas (DM_USINAS) — o portal não distingue "nossas", então a lista vem do banco
    alvo = nossas_usinas()
    if not alvo:
        raise SystemExit('DM_USINAS vazia/ausente — rode a carga Acesso (carregar_acesso.py --aplicar) antes')

    # 3) LANÇAMENTOS de cada usina (scrape leve, reusa detectar_tela.js)
    tela = carregar_js('detectar_tela.js')
    page.evaluate('(alvo) => { window.__alvo = alvo; }', alvo)
    page.evaluate(tela)
    # espera o scrape terminar (window.__fimSnap)
    page.wait_for_function('() => window.__fimSnap === true', timeout=len(alvo) * 20000 + 60000)
    snap = page.evaluate('() => window.__snap')
    # garante distribuidora/uf no snapshot (o scrape de lançamentos não relê esses campos)
    porid = {u['id']: u for u in alvo}
    for r in snap:
        g = porid.get(r['id']) or {}
        r.setdefault('distribuidora', g.get('distribuidora'))
        r.setdefault('uf', g.get('uf'))
    browser.close()
    return snap


def main():
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise SystemExit('Playwright não instalado. No container: pip install playwright && playwright install chromium')
    os.makedirs(SAIDA, exist_ok=True)
    with sync_playwright() as pw:
        snap = scrape(pw)
    stamp = datetime.now().strftime('%Y%m%d_%H%M%S')
    sp = os.path.join(SAIDA, f'snapshot_{stamp}.json')
    json.dump(snap, open(sp, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'snapshot: {sp} ({len(snap)} usinas)')
    # chama o motor de diff contra o banco
    rc = subprocess.call([sys.executable, '-I', '-X', 'utf8',
                          os.path.join(AQUI, 'detectar.py'), 'diff', sp, '--db'])
    return rc


if __name__ == '__main__':
    sys.exit(main())
