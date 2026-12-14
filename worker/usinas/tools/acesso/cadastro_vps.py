"""Cadastro das usinas — scrape headless na VPS (login Thopen + coleta_cadastro.js). SÓ LEITURA.

Loga no Thopen (mesmas credenciais do detector/coletor, via env), roda coleta_cadastro.js nas
usinas do alvo e devolve, por usina, os campos de cadastro/datas e a lista de anexos.
Não baixa arquivos nem grava banco. Saída: JSON {id_usina: {id, nome, campos{...}, anexos[...]}}.

Uso:
  THOPEN_USER=... THOPEN_PASS=... python -I -X utf8 cadastro_vps.py <alvo.json> <saida.json>

alvo.json = [{"id":1,"nome":"UTE Macaé 1.1"}, ...]   (nome = DM_USINAS.nome)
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
    if len(sys.argv) < 3:
        raise SystemExit('uso: cadastro_vps.py <alvo.json> <saida.json>')
    alvo = json.load(open(sys.argv[1], encoding='utf-8'))
    saida = sys.argv[2]
    user, senha = os.environ.get('THOPEN_USER'), os.environ.get('THOPEN_PASS')
    if not user or not senha:
        raise SystemExit('faltam THOPEN_USER / THOPEN_PASS no ambiente')
    js = open(os.path.join(AQUI, 'coleta_cadastro.js'), encoding='utf-8').read()
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise SystemExit('Playwright não instalado no venv')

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
        # SCRAPE — ~5s por usina (form + anexos); folga generosa
        page.evaluate('(d) => { window.__alvo = d; }', alvo)
        page.evaluate(js)
        page.wait_for_function('() => window.__fimTudo === true', timeout=len(alvo) * 20000 + 120000)
        res = page.evaluate('() => window.__res')
        browser.close()

    json.dump(res, open(saida, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    oks = sum(1 for u in res.values() if u.get('campos') and not u.get('erro'))
    anx = sum(len(u.get('anexos', [])) for u in res.values())
    erros = [u['id'] for u in res.values() if u.get('erro')]
    print(f'saida: {saida}')
    print(f'usinas: {len(res)} | com cadastro: {oks} | anexos totais: {anx} | com erro: {erros}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
