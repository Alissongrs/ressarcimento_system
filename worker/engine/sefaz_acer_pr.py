# -*- coding: utf-8 -*-
"""Fase 2 SEFAZ (NF3e) da ACER — UF PR (41), que o SVRS não atende.

O portal fazenda.pr.gov.br/nf3e/qrcode fica atrás do F5/Imperva: só responde a um
navegador real que já passou o desafio. Por isso a CONSULTA é feita no Chrome
(fetch same-origin, reusando a sessão), e este script só cuida das pontas em banco:

  --dump <arquivo.txt>   grava as chaves-alvo (1 por linha) p/ carregar no navegador.
                         Recentes por padrão (emissão >= 2511, dentro da janela ~13m).
                         --todas inclui as antigas; --only-missing pula já consultadas.
  --gravar <res.json>    lê os resultados do navegador (lista de objetos com a chave)
                         e grava no PROD as colunas SEFAZ, com o MESMO gate de
                         divergência direção-ciente do reconciliar. DRY-RUN por padrão.

O endpoint do PR devolve o valor LÍQUIDO (compensação GD já subtraída), que bate com o
total a pagar da fatura — igual ao valor_total_numerico das demais UFs. Sem inflação.

Uso:
  python -I -X utf8 sefaz_acer_pr.py --dump alvos_pr.txt --only-missing
  python -I -X utf8 sefaz_acer_pr.py --gravar resultados_pr.json            # dry-run
  python -I -X utf8 sefaz_acer_pr.py --gravar resultados_pr.json --commit   # grava PROD
"""
from __future__ import annotations
import argparse
import json
import os
import re
import sys
from datetime import datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
if AQUI not in sys.path:
    sys.path.insert(0, AQUI)

# reaproveita conexão, formatação e gate do reconciliar
from sefaz_acer_reconciliar import (  # noqa: E402
    conectar, _fmt_cnpj, _parse_dt, _flag_divergencia, TABELA,
)

# chave limpa (44 díg., modelo 66) direto do JSON de extração
CHAVE_SQL = r"""REGEXP_REPLACE(COALESCE(
  NULLIF(JSON_UNQUOTE(JSON_EXTRACT(extracao_raw_json,'$.bert.QR_CODE_CHAVE_ACESSO')),'null'),
  JSON_UNQUOTE(JSON_EXTRACT(extracao_raw_json,'$.normalization.QR_CODE_CHAVE_ACESSO'))
), '[^0-9]','')"""

AAMM_CORTE = '2511'  # emissão >= nov/2025 = dentro da janela de retenção (~13 meses)


def carregar_alvos(todas, only_missing):
    cond = ["CHAR_LENGTH(chave)=44", "SUBSTRING(chave,21,2)='66'", "LEFT(chave,2)='41'"]
    if not todas:
        cond.append("SUBSTRING(chave,3,4) >= '%s'" % AAMM_CORTE)
    if only_missing:
        cond.append('sefaz_consultado_em IS NULL')
    sql = f"""
        SELECT id, valor_total_fatura, chave FROM (
          SELECT id, valor_total_fatura, sefaz_consultado_em, {CHAVE_SQL} AS chave
          FROM {TABELA} WHERE mes_referencia REGEXP '^[0-9]{{4}}-[0-9]{{2}}'
        ) t
        WHERE {' AND '.join(cond)}
    """
    conn = conectar()
    cur = conn.cursor()
    cur.execute(sql)
    rows = [{'id': r[0], 'fat': float(r[1]) if r[1] is not None else None, 'chave': r[2]}
            for r in cur.fetchall()]
    cur.close()
    conn.close()
    return rows


def cmd_dump(args):
    rows = carregar_alvos(args.todas, args.only_missing)
    with open(args.dump, 'w', encoding='utf-8') as f:
        for r in rows:
            f.write(r['chave'] + '\n')
    # mapa chave -> (id, fat) p/ a gravação (mesma seleção)
    mapa = os.path.splitext(args.dump)[0] + '_mapa.json'
    with open(mapa, 'w', encoding='utf-8') as f:
        json.dump({r['chave']: [r['id'], r['fat']] for r in rows}, f)
    print(f'alvos PR: {len(rows)} chaves -> {args.dump}')
    print(f'mapa chave->id,fat -> {mapa}')


SQL_UPDATE = f"""
    UPDATE {TABELA} SET
      chave_nfe=%s, valor_total_sefaz=%s, qtd_itens_sefaz=%s,
      cnpj_emissor_sefaz=%s, data_emissao_sefaz=%s,
      protocolo_autorizacao_sefaz=%s, sefaz_consultado_em=%s,
      flag_divergencia_valor_sefaz=%s
    WHERE id=%s
"""
SQL_STAMP = f"UPDATE {TABELA} SET sefaz_consultado_em=%s WHERE id=%s"


def cmd_gravar(args):
    with open(args.gravar, encoding='utf-8') as f:
        res = json.load(f)
    if isinstance(res, dict):  # aceita {chave: {...}} ou [ {...} ]
        res = [{'chave': k, **v} for k, v in res.items()]
    # mapa chave->id,fat
    mapa_path = args.mapa
    if not mapa_path:
        raise SystemExit('--mapa <arquivo_mapa.json> obrigatorio na gravacao')
    with open(mapa_path, encoding='utf-8') as f:
        mapa = json.load(f)

    agora = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    upd, stamp, pulados, flag1 = [], [], 0, 0
    for r in res:
        ch = r.get('chave')
        info = mapa.get(ch)
        if not info:
            pulados += 1
            continue
        rid, fat = info[0], info[1]
        st = r.get('status')
        if st == 'ok' and r.get('valor') is not None:
            vt = float(r['valor'])
            flag = _flag_divergencia(vt, fat)
            if flag == 1:
                flag1 += 1
            upd.append((
                ch, vt, r.get('qtd'),
                _fmt_cnpj(ch[6:20]), _parse_dt(r.get('data')) or _parse_dt_br(r.get('data')),
                (r.get('prot') or None), agora, flag, rid,
            ))
        elif st in ('nao_encontrada', 'sem_itens', 'sem_nf3e'):
            stamp.append((agora, rid))
        else:
            pulados += 1  # challenge/exc: transiente, nao carimba
    print(f'resultados: {len(res)} | update: {len(upd)} | stamp(sem dado): {len(stamp)} '
          f'| pulados(transiente/sem-mapa): {pulados} | flag_divergencia=1: {flag1}')
    if not args.commit:
        print('DRY-RUN — nada gravado. Use --commit para gravar no PROD.')
        return
    conn = conectar()
    cur = conn.cursor()
    n = 0
    for row in upd:
        cur.execute(SQL_UPDATE, row)
        n += 1
        if n % 500 == 0:
            conn.commit()
    for row in stamp:
        cur.execute(SQL_STAMP, row)
        n += 1
        if n % 500 == 0:
            conn.commit()
    conn.commit()
    cur.close()
    conn.close()
    print(f'GRAVADO no PROD: {len(upd)} com dados + {len(stamp)} carimbadas sem dado.')


def _parse_dt_br(s):
    """dd/mm/yyyy hh:mm:ss -> ISO (compat; _parse_dt ja cobre, fica de reforco)."""
    if not s:
        return None
    m = re.search(r'(\d{2})/(\d{2})/(\d{4})\D+(\d{2}):(\d{2}):(\d{2})', s)
    if not m:
        return None
    dd, mm, yy, h, mi, se = m.groups()
    return f'{yy}-{mm}-{dd} {h}:{mi}:{se}'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dump', help='grava chaves-alvo (1/linha) neste arquivo')
    ap.add_argument('--todas', action='store_true', help='inclui emissoes antigas (< nov/2025)')
    ap.add_argument('--only-missing', action='store_true', help='so chaves ainda nao consultadas')
    ap.add_argument('--gravar', help='arquivo JSON com resultados do navegador')
    ap.add_argument('--mapa', help='arquivo _mapa.json gerado pelo --dump')
    ap.add_argument('--commit', action='store_true', help='grava no PROD (padrao: dry-run)')
    args = ap.parse_args()
    if args.dump:
        cmd_dump(args)
    elif args.gravar:
        cmd_gravar(args)
    else:
        ap.error('use --dump ou --gravar')


if __name__ == '__main__':
    main()
