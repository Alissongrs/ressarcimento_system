"""Fase B — orquestração (VPS): processa as faturas NOVAS que o detector achou.

Encadeia: relatório do detector → raspa URLs dos meses novos → baixa PDFs → monta dados →
grava com GATE_SEFAZ (gate de reconciliação NF3e: grava as GRAVARIA, retém as SEGURA).
SEM --aplicar = dry-run (nada grava). Sempre consulta o SEFAZ ao vivo (nota pode ter sido substituída).

Uso:
  python -I -X utf8 processar_novas.py                       # dry-run, usa o último relatório do detector
  python -I -X utf8 processar_novas.py --aplicar             # grava (gated)
  python -I -X utf8 processar_novas.py --relatorio <a.json>  # relatório específico
  python -I -X utf8 processar_novas.py --saida-scrape <s.json>  # pula o scrape (usa coleta pronta; p/ teste)

Env: THOPEN_USER/THOPEN_PASS (scrape), FATURAS_USINAS_DIR (onde baixa os PDFs), SURE_IA_DIR (banco).
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
import urllib.request
from datetime import datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
_TOOLS = os.environ.get('USINAS_TOOLS', os.path.join(AQUI, os.pardir))
sys.path.insert(0, AQUI)
sys.path.insert(0, _TOOLS)
import carregar  # noqa: E402  (carregar.DB + mysql, resolvido pelo padrão candidato)
import mysql.connector  # noqa: E402

DETECCAO = os.path.join(_TOOLS, 'deteccao')
PASTAS = os.environ.get('FATURAS_USINAS_DIR',
                        r'C:\Users\AlissonGonçalvesRodr\OneDrive - AMEnergia\Área de Trabalho\Docker\faturas_usinas_acesso')
PREF = os.environ.get('ACESSO_PREFIXO_LINK',
                      'https://arquivos-faturas.s3.us-east-2.amazonaws.com/rzk-ml/fatura-upload/')
# colunas do DM_USINAS que viram o cadastro da usina no dados
COLS_DM = ['nome', 'projeto', 'distribuidora', 'ug', 'finalidade', 'situacao', 'fonte',
           'titular', 'cidade', 'uf', 'mwp', 'geracao_estimada_kwh', 'pasta_usina_thopen']


def log(*a):
    print(*a, flush=True)


def pasta_local(uid, nome):
    return f'{int(uid):04d}_' + re.sub(r'[^0-9A-Za-z.]+', '_', nome or f'usina_{uid}').strip('_')


def mes_db(mm):  # MM/AAAA -> AAAA-MM
    return f'{mm[3:]}-{mm[:2]}'


def limpa_num(s):
    """Tira 'R$' e ' kWh' do valor raspado → o num() do carregar_acesso aceita (ex.: '404.600,000')."""
    if s is None:
        return None
    s = re.sub(r'\s*(kWh|kW|R\$)\s*', '', str(s)).strip()
    return s or None


def ultimo_relatorio():
    fs = sorted(glob.glob(os.path.join(DETECCAO, 'relatorio_*.json')))
    return fs[-1] if fs else None


def carrega_dm(uids):
    """Cadastro das usinas (DM_USINAS) p/ os ids dados → {id: dict}."""
    if not uids:
        return {}
    c = mysql.connector.connect(**carregar.DB)
    cur = c.cursor()
    q = ','.join(['%s'] * len(uids))
    cur.execute(f"SELECT id_usina,{','.join(COLS_DM)} FROM DM_USINAS WHERE id_usina IN ({q})", list(uids))
    out = {}
    for r in cur.fetchall():
        out[int(r[0])] = dict(zip(COLS_DM, r[1:]))
    cur.close()
    c.close()
    return out


def scrape(alvo, meses, destino):
    """Raspa as URLs dos meses-alvo via coletar_vps.py (Playwright headless)."""
    palvo = os.path.join(destino, 'alvo.json')
    pmeses = os.path.join(destino, 'meses.json')
    psaida = os.path.join(destino, 'saida_scrape.json')
    json.dump(alvo, open(palvo, 'w', encoding='utf-8'), ensure_ascii=False)
    json.dump(meses, open(pmeses, 'w', encoding='utf-8'), ensure_ascii=False)
    rc = subprocess.call([sys.executable, '-I', '-X', 'utf8',
                          os.path.join(AQUI, 'coletar_vps.py'), palvo, pmeses, psaida])
    if rc != 0 or not os.path.exists(psaida):
        raise SystemExit(f'scrape falhou (rc={rc})')
    return json.load(open(psaida, encoding='utf-8'))


def baixa(url, destino_pdf):
    os.makedirs(os.path.dirname(destino_pdf), exist_ok=True)
    req = urllib.request.Request(url, headers={'User-Agent': 'usinas-fase-b'})
    with urllib.request.urlopen(req, timeout=120) as r, open(destino_pdf, 'wb') as f:
        f.write(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--relatorio')
    ap.add_argument('--saida-scrape', help='pula o scrape e usa esta coleta pronta (teste)')
    ap.add_argument('--aplicar', action='store_true')
    ap.add_argument('--limite', type=int, default=0)
    args = ap.parse_args()

    rel_path = args.relatorio or ultimo_relatorio()
    if not rel_path:
        raise SystemExit('nenhum relatório do detector encontrado em ' + DETECCAO)
    rel = json.load(open(rel_path, encoding='utf-8'))
    novas = rel.get('faturas_novas', [])
    reemit = rel.get('faturas_reemitidas', [])
    log(f'relatório: {os.path.basename(rel_path)} | faturas_novas: {len(novas)} | reemitidas: {len(reemit)}')
    if reemit:
        log(f'  (nota: {len(reemit)} reemitidas NÃO processadas nesta versão — tratamento à parte)')
    if args.limite:
        novas = novas[:args.limite]
    if not novas:
        log('nada a processar.'); return 0

    # meses-alvo por usina
    meses, nomes = {}, {}
    for f in novas:
        uid = str(f['id_usina'])
        meses.setdefault(uid, []).append(f['mes'])
        nomes[uid] = f.get('nome')
    alvo = [{'id': int(uid), 'nome': nomes[uid]} for uid in meses]
    uids = [int(x) for x in meses]

    destino = os.path.join(DETECCAO, 'fase_b_work')
    os.makedirs(destino, exist_ok=True)

    # 1) scrape das URLs (ou coleta pronta p/ teste)
    if args.saida_scrape:
        coleta = json.load(open(args.saida_scrape, encoding='utf-8'))
        log(f'usando coleta pronta: {args.saida_scrape}')
    else:
        log(f'raspando URLs de {len(alvo)} usina(s) / {sum(len(v) for v in meses.values())} mês(es)…')
        coleta = scrape(alvo, meses, destino)
    # normaliza: aceita dict {id: {...}} ou lista [{id,...}]
    if isinstance(coleta, list):
        coleta = {str(u['id']): u for u in coleta if 'id' in u}

    # 2) cadastro das usinas
    dm = carrega_dm(uids)

    # 3) baixa PDFs + monta dados
    dmeses = {int(k): set(v) for k, v in meses.items()}
    usinas_dados, baixados, sem_url, falhas = [], 0, [], []
    for uid in uids:
        info = coleta.get(str(uid)) or coleta.get(uid) or {}
        linhas = info.get('linhas', [])
        if uid not in dm:
            falhas.append(f'usina {uid} não está no DM_USINAS'); continue
        cad = dm[uid]
        pl = pasta_local(uid, cad['nome'])
        lancs = []
        for l in linhas:
            cel = l.get('cel') or []
            mm = cel[0] if cel else ''
            if mm not in dmeses[uid]:
                continue
            url = l.get('url')
            if not url:
                sem_url.append((uid, mm)); continue
            pdf = os.path.join(PASTAS, pl, mes_db(mm) + '.pdf')
            if not os.path.exists(pdf):
                try:
                    baixa(url, pdf); baixados += 1
                except Exception as e:  # noqa: BLE001
                    falhas.append(f'{uid} {mm}: download {type(e).__name__}'); continue
            g = lambda i: cel[i] if len(cel) > i else None
            lancs.append([cel[0], g(1), limpa_num(g(2)), limpa_num(g(3)), limpa_num(g(4)),
                          limpa_num(g(5)), limpa_num(g(6)), limpa_num(g(7)), url])
        if lancs:
            u = {'id_usina': uid, 'pasta_local': pl, **{k: cad.get(k) for k in COLS_DM}, 'lancamentos': lancs}
            usinas_dados.append(u)

    log(f'PDFs baixados: {baixados} | sem URL (sem PDF no portal): {len(sem_url)} | falhas: {len(falhas)}')
    if sem_url:
        log('  sem PDF: ' + ', '.join(f'{u}/{m}' for u, m in sem_url[:12]) + ('…' if len(sem_url) > 12 else ''))
    for f in falhas:
        log('  FALHA: ' + f)
    if not usinas_dados:
        log('nenhuma fatura com PDF p/ gravar.'); return 0

    # 4) monta novas.json
    novas_json = {'_leia': f'Fase B automático — gerado de {os.path.basename(rel_path)}',
                  'prefixo_link': PREF, 'usinas': usinas_dados}
    pnovas = os.path.join(destino, 'novas.json')
    json.dump(novas_json, open(pnovas, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    nlan = sum(len(u['lancamentos']) for u in usinas_dados)
    log(f'novas.json: {len(usinas_dados)} usina(s) / {nlan} lançamento(s) → {pnovas}')

    # 5) grava com gate (dry-run ou --aplicar)
    env = dict(os.environ, GATE_SEFAZ='1')
    cmd = [sys.executable, '-I', '-X', 'utf8', os.path.join(AQUI, 'carregar_acesso.py'), '--dados', pnovas]
    if args.aplicar:
        cmd.append('--aplicar')
    log(f'\n=== carregar_acesso (GATE_SEFAZ=1{", --aplicar" if args.aplicar else " dry-run"}) ===')
    return subprocess.call(cmd, env=env)


if __name__ == '__main__':
    sys.exit(main())
