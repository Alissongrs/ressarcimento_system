# -*- coding: utf-8 -*-
"""Passo visual (OpenAI) sobre as divergências SEFAZ da ACER.

Para cada fatura com flag_divergencia_valor_sefaz=1 (extração ≠ NF3e), baixa o PDF,
renderiza as primeiras páginas e pede ao modelo de visão que LEIA o total impresso.
Depois arbitra quem está certo comparando o total lido com o da extração e com o da SEFAZ:

  - sefaz_correto   : visual ≈ SEFAZ e ≠ fatura  → a extração subcapturou (pegou subtotal)
  - fatura_correta  : visual ≈ fatura e ≠ SEFAZ  → a NF difere do impresso (ex.: nota líquida)
  - ambos_diferentes: visual ≠ ambos            → revisão humana
  - iguais          : visual ≈ aos dois          → não era divergência real (tolerância)
  - inconclusivo    : o modelo não leu um total confiável

Reaproveita leitura_visual.py (render, chamar_openai, validar_leitura). Roda LOCAL (sem VPS).
DRY-RUN por padrão (não grava); --commit grava o veredito (requer coluna, ver --help).

Uso:
  python -I -X utf8 sefaz_acer_visual.py --limit 15                       # piloto, dry-run
  python -I -X utf8 sefaz_acer_visual.py --limit 15 --modelo gpt-5.4-mini # escolhe o modelo
  python -I -X utf8 sefaz_acer_visual.py --limit 0 --commit               # tudo, grava (após aprovar coluna)
"""
from __future__ import annotations
import argparse
import json
import os
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

os.environ.setdefault('SKIP_SEFAZ', '1')
os.environ.setdefault('PDF_PIPELINE_NO_OCR', '1')

AQUI = os.path.dirname(os.path.abspath(__file__))
ACESSO = os.path.normpath(os.path.join(AQUI, '..', 'usinas', 'tools', 'acesso'))
for p in (AQUI, ACESSO):
    if p not in sys.path:
        sys.path.insert(0, p)

import db_env  # noqa: E402
import leitura_visual as lv  # noqa: E402

TABELA = 'FATURA_ACER_DADOS_EXTRAIDOS'
VALOR_TOL_ABS = 1.00
VALOR_TOL_REL = 0.02
COL_VEREDITO = 'veredito_sefaz_visual_json'  # coluna de destino (JSON), criada só na aprovação


def conectar():
    db_env.carregar_env()
    cfg = db_env.dsn_para_dict(os.environ.get('DB_APP_URL', ''))
    if not cfg:
        raise SystemExit('DB_APP_URL ausente/invalida no backend/.env')
    import pymysql
    return pymysql.connect(host=cfg['host'], port=cfg['port'], user=cfg['user'],
                           password=cfg['password'], database=cfg['database'],
                           charset='utf8mb4', autocommit=False)


def carregar_alvo(limit, ids, so_pendentes, ordem='diff'):
    cond = ['flag_divergencia_valor_sefaz = 1', "link_fatura LIKE 'http%'"]
    if ids:
        cond.append('id IN (%s)' % ','.join(str(int(i)) for i in ids))
    col_extra = ''
    if so_pendentes:
        # só as ainda sem veredito visual (quando a coluna já existe)
        cond.append(f"({COL_VEREDITO} IS NULL OR JSON_LENGTH({COL_VEREDITO})=0)")
    order = {'diff': 'ABS(valor_total_sefaz - valor_total_fatura) DESC',
             'rand': 'RAND()', 'id': 'id'}.get(ordem, 'id')
    sql = f"""
        SELECT id, link_fatura, valor_total_fatura, valor_total_sefaz, distribuidora {col_extra}
          FROM {TABELA}
         WHERE {' AND '.join(cond)}
         ORDER BY {order}
         {'LIMIT %d' % int(limit) if limit else ''}
    """
    conn = conectar()
    cur = conn.cursor()
    cur.execute(sql)
    out = [{'id': r[0], 'link': r[1],
            'v_fat': float(r[2]) if r[2] is not None else None,
            'v_sefaz': float(r[3]) if r[3] is not None else None,
            'distribuidora': r[4]} for r in cur.fetchall()]
    cur.close()
    conn.close()
    return out


def _bate(a, b):
    if a is None or b is None:
        return False
    dif = abs(a - b)
    rel = dif / abs(b) if b else (0 if dif == 0 else 1)
    return dif <= VALOR_TOL_ABS or rel <= VALOR_TOL_REL


def _veredito(v_fat, v_sefaz, v_visual):
    if v_visual is None:
        return 'inconclusivo'
    bs, bf = _bate(v_visual, v_sefaz), _bate(v_visual, v_fat)
    if bs and bf:
        return 'iguais'
    if bs:
        return 'sefaz_correto'
    if bf:
        return 'fatura_correta'
    return 'ambos_diferentes'


def _pdf_link(link: str) -> str:
    """O link_fatura da Acer aponta pro JSON de extração (<uuid>.pdf.json); o PDF real é o
    mesmo caminho sem o .json final."""
    link = (link or '').strip()
    if link.lower().endswith('.pdf.json'):
        return link[:-len('.json')]
    return link


def processar_um(alvo, modelo):
    """Baixa, lê com OpenAI e arbitra. Devolve o alvo enriquecido com veredito + total visual."""
    out = {**alvo}
    try:
        pdf = lv.baixar(_pdf_link(alvo['link']))
    except Exception as e:  # noqa: BLE001
        return {**out, 'veredito': 'erro', 'erro': f'download: {type(e).__name__}: {str(e)[:120]}'}
    if not pdf:
        return {**out, 'veredito': 'erro', 'erro': 'download vazio / não é PDF'}
    resp, val, erro = lv.ler_pdf(pdf, f"acer{alvo['id']}", motor='openai')
    tokens = dict(lv.ULTIMO_USO)
    if erro and not val:
        return {**out, 'veredito': 'erro', 'erro': erro[:160], 'tokens': tokens}
    # total validado (soma dos itens = total) tem prioridade; senão o total_a_pagar cru lido
    v_visual = (val or {}).get('colunas', {}).get('valor_total_fatura')
    validado = v_visual is not None
    if v_visual is None:
        v_visual = lv._num(((resp or {}).get('identificacao') or {}).get('total_a_pagar'))
    ver = _veredito(alvo['v_fat'], alvo['v_sefaz'], v_visual)
    return {**out, 'veredito': ver, 'v_visual': v_visual, 'validado': validado,
            'blocos': (val or {}).get('blocos'), 'tokens': tokens}


SQL_GRAVAR = f"""
    UPDATE {TABELA}
       SET {COL_VEREDITO} = CAST(%s AS JSON)
     WHERE id = %s
"""


def gravar(res):
    conn = conectar()
    cur = conn.cursor()
    agora = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    n = 0
    for r in res:
        if r['veredito'] in ('erro',):
            continue
        payload = json.dumps({
            'veredito': r['veredito'],
            'total_visual': r.get('v_visual'),
            'validado': bool(r.get('validado')),
            'total_fatura': r.get('v_fat'),
            'total_sefaz': r.get('v_sefaz'),
            'modelo': r.get('modelo'),
            'em': agora,
        }, ensure_ascii=False)
        cur.execute(SQL_GRAVAR, (payload, r['id']))
        n += 1
        if n % 200 == 0:
            conn.commit()
    conn.commit()
    cur.close()
    conn.close()
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0, help='máx. faturas (0 = todas)')
    ap.add_argument('--threads', type=int, default=4)
    ap.add_argument('--modelo', default='gpt-5.4-mini', help='gpt-5.4-nano | gpt-5.4-mini | gpt-4.1-mini')
    ap.add_argument('--ids', default='', help='lista de ids, separada por vírgula')
    ap.add_argument('--so-pendentes', action='store_true', help='só as ainda sem veredito (coluna já criada)')
    ap.add_argument('--ordem', default='diff', help='diff (maior divergência) | rand | id')
    ap.add_argument('--commit', action='store_true', help=f'grava em {COL_VEREDITO} (coluna precisa existir)')
    args = ap.parse_args()
    lv.MODELO_OPENAI = args.modelo
    lv.MOTOR = 'openai'
    ids = [int(x) for x in args.ids.split(',') if x.strip()] if args.ids else None

    alvo = carregar_alvo(args.limit, ids, args.so_pendentes, ordem=args.ordem)
    print(f'alvo: {len(alvo)} divergências SEFAZ (com link http) | modelo={args.modelo}', flush=True)
    if not alvo:
        return

    res = []
    with ThreadPoolExecutor(max_workers=args.threads) as ex:
        for i, r in enumerate(ex.map(lambda a: processar_um(a, args.modelo), alvo), 1):
            r['modelo'] = args.modelo
            res.append(r)
            if i % 10 == 0:
                print(f'  ...{i}/{len(alvo)}', flush=True)

    por_ver = Counter(r['veredito'] for r in res)
    tin = sum((r.get('tokens') or {}).get('prompt_tokens', 0) for r in res)
    tout = sum((r.get('tokens') or {}).get('completion_tokens', 0) for r in res)

    print('\n=== RESULTADO (passo visual OpenAI) ===', flush=True)
    print('veredito:', dict(por_ver), flush=True)
    print(f'tokens: entrada={tin} saída={tout}', flush=True)
    # amostra legível
    print('\namostra (até 25):', flush=True)
    for r in res[:25]:
        if r['veredito'] == 'erro':
            print(f"  id {r['id']} ({r.get('distribuidora')}): ERRO {r.get('erro')}", flush=True)
        else:
            flag = 'val' if r.get('validado') else 'cru'
            print(f"  id {r['id']} ({r.get('distribuidora')}): {r['veredito']:16s} "
                  f"fat={r['v_fat']} sefaz={r['v_sefaz']} visual={r.get('v_visual')} [{flag}]", flush=True)

    if args.commit:
        try:
            n = gravar(res)
            print(f'\nGRAVADO no PROD: {n} vereditos em {COL_VEREDITO}.', flush=True)
        except Exception as e:  # noqa: BLE001
            print(f'\n[!] não gravou ({type(e).__name__}: {str(e)[:160]}). A coluna {COL_VEREDITO} existe?', flush=True)
    else:
        print('\n(dry-run — nada gravado. Use --commit após criar a coluna.)', flush=True)


if __name__ == '__main__':
    main()
