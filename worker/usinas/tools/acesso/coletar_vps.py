"""Fase 2 (catch-up) — scrape headless de COLETA na VPS: pega as URLs dos PDFs dos meses-alvo.

Loga no Thopen (mesmas credenciais do detector, via env), roda coleta_lote.js nas usinas do
alvo e filtra pelos meses-alvo, capturando a URL do PDF de cada lançamento. SÓ LEITURA do portal
(não baixa, não grava banco). Saída: JSON {id_usina: {id, nome, linhas:[{cel, url, obs}]}}.

Uso:
  THOPEN_USER=... THOPEN_PASS=... python -I -X utf8 coletar_vps.py <alvo.json> <meses.json> <saida.json>

alvo.json  = [{"id":22,"nome":"UFV Borda da Mata 1.1"}, ...]
meses.json = {"22":["08/2025",...], ...}
"""
import json
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
if AQUI not in sys.path:
    sys.path.insert(0, AQUI)

CFG = {
    'url': os.environ.get('THOPEN_URL', 'https://rzk.acessoenergia.com.br').rstrip('/'),
    'login_path': '/auth/login',
    'sel_user': '#email',
    'sel_pass': '#password',
    'sel_submit': 'button:has-text("Acessar")',
    'login_fail_url': '/auth/login',
}


def main():
    if len(sys.argv) < 4:
        raise SystemExit('uso: coletar_vps.py <alvo.json> <meses.json> <saida.json>')
    alvo = json.load(open(sys.argv[1], encoding='utf-8'))
    meses = json.load(open(sys.argv[2], encoding='utf-8'))
    saida = sys.argv[3]
    user, senha = os.environ.get('THOPEN_USER'), os.environ.get('THOPEN_PASS')
    if not user or not senha:
        raise SystemExit('faltam THOPEN_USER / THOPEN_PASS no ambiente')
    js = open(os.path.join(AQUI, 'coleta_lote.js'), encoding='utf-8').read()
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise SystemExit('Playwright não instalado no venv')

    total_meses = sum(len(v) for v in meses.values())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=os.environ.get('HEADLESS', '1') != '0')
        page = browser.new_context().new_page()
        page.set_default_timeout(45000)
        # LOGIN
        page.goto(CFG['url'] + CFG['login_path'])
        page.fill(CFG['sel_user'], user)
        page.fill(CFG['sel_pass'], senha)
        page.click(CFG['sel_submit'])
        try:
            page.wait_for_url(lambda u: CFG['login_fail_url'] not in u, timeout=30000)
        except Exception:
            pass
        page.wait_for_load_state('networkidle')
        if CFG['login_fail_url'] in page.url:
            raise SystemExit('login falhou (continuou em %s)' % CFG['login_fail_url'])
        # SCRAPE
        page.evaluate('(d) => { window.__alvo = d.alvo; window.__meses = d.meses; }', {'alvo': alvo, 'meses': meses})
        page.evaluate(js)
        # modal por mês ~5s; folga generosa
        page.wait_for_function('() => window.__fimTudo === true', timeout=total_meses * 15000 + 120000)
        res = page.evaluate('() => window.__res')
        browser.close()

    json.dump(res, open(saida, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    achou = sum(1 for u in res.values() for l in u.get('linhas', []) if l.get('url'))
    semurl = sum(1 for u in res.values() for l in u.get('linhas', []) if not l.get('url'))
    erros = [u['id'] for u in res.values() if u.get('erro')]
    print(f'saida: {saida}')
    print(f'usinas: {len(res)} | linhas com URL: {achou} | sem URL: {semurl} | usinas com erro: {erros}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
