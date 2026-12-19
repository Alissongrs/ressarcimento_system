# -*- coding: utf-8 -*-
"""Reconciliação SEFAZ (NF3e) das faturas da ACER (FATURA_ACER_DADOS_EXTRAIDOS).

Mesmo motor das usinas: consultar_nf3e() (QRCode público, cache SQLite permanente).
A chave de acesso vem do JSON de extração (bert.QR_CODE_CHAVE_ACESSO ou normalization.*).
Grava nas colunas SEFAZ que já existem na tabela (vazias): valor_total_sefaz, chave_nfe,
qtd_itens_sefaz, cnpj_emissor_sefaz, ie_emissor_sefaz, data_emissao_sefaz,
protocolo_autorizacao_sefaz, sefaz_consultado_em, flag_divergencia_valor_sefaz.

PR (41) e MS (50) NÃO entram aqui: o SVRS responde "não consta"; exigem o navegador
logado (fase 2). Roda LOCAL (sem VPS). DRY-RUN por padrão; --commit grava no PROD.

Uso:
  python -I -X utf8 sefaz_acer_reconciliar.py --limit 400            # piloto, dry-run
  python -I -X utf8 sefaz_acer_reconciliar.py --limit 400 --commit   # piloto, grava
  python -I -X utf8 sefaz_acer_reconciliar.py --only-missing --commit --threads 10  # tudo
"""
from __future__ import annotations
import argparse
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
ACESSO = os.path.normpath(os.path.join(AQUI, '..', 'usinas', 'tools', 'acesso'))
for p in (AQUI, ACESSO):
    if p not in sys.path:
        sys.path.insert(0, p)

import db_env  # noqa: E402
from consultar_nf3e_sefaz import consultar_nf3e, chave_valida, UF_CODIGO  # noqa: E402

TABELA = 'FATURA_ACER_DADOS_EXTRAIDOS'
# UFs resolvidas no automático (SVRS/MT/MG) — todas menos PR(41) e MS(50), que precisam de navegador.
UFS_AUTO = sorted(set(UF_CODIGO) - {'41', '50'})

# Tolerância da divergência de valor.
VALOR_TOL_ABS = 1.00        # R$
VALOR_TOL_REL = 0.02        # 2% (compat.)
VALOR_TOL_REL_MENOR = 0.05  # 5% — margem p/ marcar SEFAZ MENOR que a fatura (possível sobre-captura)


def _flag_divergencia(vt, v_fat):
    """Gate de divergência de valor — direção-ciente (achado do passo visual OpenAI, 18/12/2026).

    O passo visual conferiu 148 divergências (147 = extração correta): SEFAZ MAIOR que o total a
    pagar é o padrão ESPERADO da carteira Acer (NF3e reporta o bruto; a fatura cobra o líquido de
    compensação GD) — NÃO é erro, não marca. Só marca SEFAZ MENOR que a fatura além de 5% (único
    caso onde sobre-captura da extração é plausível; hoje = 0 linhas). A sub-captura real (SEFAZ
    maior E errado, ~1%) é indistinguível por valor e fica para o passo visual sob demanda."""
    if vt is None or v_fat is None:
        return None
    if vt < v_fat:
        dif = v_fat - vt
        if dif > VALOR_TOL_ABS and (dif / v_fat if v_fat else 0) > VALOR_TOL_REL_MENOR:
            return 1
    return 0


def conectar():
    db_env.carregar_env()
    cfg = db_env.dsn_para_dict(os.environ.get('DB_APP_URL', ''))
    if not cfg:
        raise SystemExit('DB_APP_URL ausente/invalida no backend/.env')
    import pymysql
    return pymysql.connect(host=cfg['host'], port=cfg['port'], user=cfg['user'],
                           password=cfg['password'], database=cfg['database'],
                           charset='utf8mb4', autocommit=False)


def _fmt_cnpj(d14: str) -> str | None:
    d = re.sub(r'\D', '', d14 or '')
    if len(d) != 14:
        return None
    return f'{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}'


def _parse_dt(s: str | None):
    if not s:
        return None
    m = re.match(r'(\d{2})/(\d{2})/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})', s.strip())
    if not m:
        return None
    dd, mm, yyyy, h, mi, se = m.groups()
    return f'{yyyy}-{mm}-{dd} {h}:{mi}:{se}'


def carregar_alvo(limit, only_missing, ids, repescar=False):
    """Lê id, valor_total_fatura e a chave limpa (44 díg., modelo 66, UF automática).
    Abre e FECHA a própria conexão — não a seguramos durante a consulta ao SEFAZ (evita
    o timeout de inatividade que derruba o socket num batch longo).

    repescar=True: reconsulta as já carimbadas mas SEM valor (timeouts/transientes do SVRS).
    O cache SQLite só guarda status 'ok', então estas batem fresco no SVRS."""
    cond = ["CHAR_LENGTH(chave)=44", "SUBSTRING(chave,21,2)='66'",
            "LEFT(chave,2) IN (%s)" % ','.join("'%s'" % u for u in UFS_AUTO)]
    if only_missing:
        cond.append('sefaz_consultado_em IS NULL')
    if repescar:
        cond.append('sefaz_consultado_em IS NOT NULL')
        cond.append('valor_total_sefaz IS NULL')
    if ids:
        cond.append('id IN (%s)' % ','.join(str(int(i)) for i in ids))
    sql = f"""
        SELECT id, valor_total_fatura, chave FROM (
          SELECT id, valor_total_fatura, sefaz_consultado_em, valor_total_sefaz,
                 REGEXP_REPLACE(COALESCE(
                   NULLIF(JSON_UNQUOTE(JSON_EXTRACT(extracao_raw_json,'$.bert.QR_CODE_CHAVE_ACESSO')),'null'),
                   JSON_UNQUOTE(JSON_EXTRACT(extracao_raw_json,'$.normalization.QR_CODE_CHAVE_ACESSO'))
                 ), '[^0-9]','') AS chave
          FROM {TABELA}
        ) t
        WHERE {' AND '.join(cond)}
        {'LIMIT %d' % int(limit) if limit else ''}
    """
    conn = conectar()
    cur = conn.cursor()
    cur.execute(sql)
    out = [{'id': r[0], 'valor_fatura': float(r[1]) if r[1] is not None else None, 'chave': r[2]}
           for r in cur.fetchall()]
    cur.close()
    conn.close()
    return out


def consultar_um(alvo):
    ch = alvo['chave']
    if not chave_valida(ch):
        return {**alvo, 'status': 'chave_invalida'}
    try:
        d = consultar_nf3e(ch)
    except Exception as e:  # noqa: BLE001
        return {**alvo, 'status': 'excecao', 'erro': f'{type(e).__name__}: {str(e)[:120]}'}
    if not d or d.get('_erro'):
        return {**alvo, 'status': 'nao_encontrada', 'erro': (d or {}).get('_erro')}
    vt = d.get('valor_total_numerico')
    emit = d.get('emitente') or {}
    cnpj = emit.get('cnpj') or _fmt_cnpj(d.get('cnpj_emissor_chave'))
    div = _flag_divergencia(vt, alvo['valor_fatura'])
    return {
        **alvo, 'status': 'ok',
        'valor_sefaz': vt,
        'qtd_itens': d.get('qtd_itens') or len(d.get('itens') or []),
        'cnpj': (cnpj or '')[:18] or None,
        'ie': (emit.get('ie') or '')[:32] or None,
        'data_emissao': _parse_dt(d.get('data_emissao')),
        'protocolo': (d.get('protocolo_autorizacao') or '')[:32] or None,
        'situacao': d.get('situacao'),
        'divergencia': div,
        'dif': (abs(vt - alvo['valor_fatura']) if vt is not None and alvo['valor_fatura'] is not None else None),
    }


SQL_UPDATE = f"""
    UPDATE {TABELA} SET
      chave_nfe=%s, valor_total_sefaz=%s, qtd_itens_sefaz=%s,
      cnpj_emissor_sefaz=%s, ie_emissor_sefaz=%s, data_emissao_sefaz=%s,
      protocolo_autorizacao_sefaz=%s, sefaz_consultado_em=%s,
      flag_divergencia_valor_sefaz=%s
    WHERE id=%s
"""


# só carimba (sem dados) as que não voltaram da SEFAZ — assim --only-missing avança e não
# reconsulta sempre. Erro de rede (excecao) NÃO entra aqui: fica NULL pra retentar depois.
SQL_STAMP = f"UPDATE {TABELA} SET sefaz_consultado_em=%s WHERE id=%s"


def gravar(res):
    conn = conectar()  # conexão fresca — a do início do batch já teria expirado após a consulta
    cur = conn.cursor()
    agora = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    n_ok = n_sem = 0
    for r in res:
        if r['status'] == 'ok':
            cur.execute(SQL_UPDATE, (
                r['chave'], r['valor_sefaz'], r['qtd_itens'],
                r['cnpj'], r['ie'], r['data_emissao'],
                r['protocolo'], agora, r['divergencia'],
                r['id'],
            ))
            n_ok += 1
        elif r['status'] in ('nao_encontrada', 'chave_invalida'):
            cur.execute(SQL_STAMP, (agora, r['id']))
            n_sem += 1
        else:
            continue  # excecao: transiente, não carimba
        if (n_ok + n_sem) % 500 == 0:
            conn.commit()
    conn.commit()
    cur.close()
    conn.close()
    return n_ok, n_sem


def recalcular_flag(commit):
    """Reavalia flag_divergencia_valor_sefaz nas linhas já gravadas (valor_total_sefaz NOT NULL)
    com o gate direção-ciente, SEM reconsultar a SEFAZ. Dry-run por padrão; conta o que mudaria."""
    conn = conectar()
    cur = conn.cursor()
    cur.execute(f"""SELECT id, valor_total_fatura, valor_total_sefaz, flag_divergencia_valor_sefaz
                      FROM {TABELA} WHERE valor_total_sefaz IS NOT NULL""")
    linhas = cur.fetchall()
    muda_1_para_0 = muda_0_para_1 = igual = 0
    pend = []
    for rid, vfat, vsef, flag_atual in linhas:
        novo = _flag_divergencia(float(vsef) if vsef is not None else None,
                                 float(vfat) if vfat is not None else None)
        if novo is None:
            continue
        atual = int(flag_atual) if flag_atual is not None else 0
        if novo == atual:
            igual += 1
            continue
        if atual == 1 and novo == 0:
            muda_1_para_0 += 1
        else:
            muda_0_para_1 += 1
        pend.append((novo, rid))
    print(f'linhas com SEFAZ: {len(linhas)} | inalteradas: {igual} | '
          f'1→0 (eram falso-positivo): {muda_1_para_0} | 0→1 (novo sinal): {muda_0_para_1}', flush=True)
    if commit and pend:
        for i, (novo, rid) in enumerate(pend, 1):
            cur.execute(f"UPDATE {TABELA} SET flag_divergencia_valor_sefaz=%s WHERE id=%s", (novo, rid))
            if i % 500 == 0:
                conn.commit()
        conn.commit()
        print(f'GRAVADO no PROD: {len(pend)} flags recalculados.', flush=True)
    elif pend:
        print('(dry-run — nada gravado. Use --commit para regravar os flags.)', flush=True)
    cur.close()
    conn.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0, help='máx. faturas (0 = todas)')
    ap.add_argument('--threads', type=int, default=8)
    ap.add_argument('--only-missing', action='store_true', help='só as sem sefaz_consultado_em')
    ap.add_argument('--repescar', action='store_true',
                    help='reconsulta as carimbadas sem valor (timeouts/transientes do SVRS)')
    ap.add_argument('--recalcular-flag', action='store_true',
                    help='reavalia o flag de divergência nas linhas já gravadas (sem reconsultar a SEFAZ)')
    ap.add_argument('--ids', default='', help='lista de ids, separada por vírgula')
    ap.add_argument('--commit', action='store_true', help='grava no PROD (padrão: dry-run)')
    args = ap.parse_args()
    ids = [int(x) for x in args.ids.split(',') if x.strip()] if args.ids else None

    if args.recalcular_flag:
        recalcular_flag(args.commit)
        return

    alvo = carregar_alvo(args.limit, args.only_missing, ids, repescar=args.repescar)
    print(f'alvo: {len(alvo)} faturas (UFs automáticas, chave válida modelo 66)', flush=True)
    if not alvo:
        return

    res = []
    with ThreadPoolExecutor(max_workers=args.threads) as ex:
        for i, r in enumerate(ex.map(consultar_um, alvo), 1):
            res.append(r)
            if i % 100 == 0:
                print(f'  ...{i}/{len(alvo)}', flush=True)

    oks = [r for r in res if r['status'] == 'ok']
    from collections import Counter
    por_status = Counter(r['status'] for r in res)
    por_erro = Counter(r.get('erro') for r in res if r['status'] in ('nao_encontrada', 'excecao'))
    por_sit = Counter(r.get('situacao') for r in oks)
    difs = [r['dif'] for r in oks if r.get('dif') is not None]
    n_div = sum(1 for r in oks if r.get('divergencia') == 1)
    n_cmp = sum(1 for r in oks if r.get('divergencia') is not None)

    print('\n=== RESULTADO ===', flush=True)
    print('status:', dict(por_status), flush=True)
    if por_erro:
        print('erros:', dict(por_erro), flush=True)
    # quebra por UF: ok vs não-encontrada (revela UF inteira caindo × retenção espalhada)
    por_uf = {}
    for r in res:
        uf = UF_CODIGO.get((r.get('chave') or '  ')[:2], '??')
        d = por_uf.setdefault(uf, {'ok': 0, 'nao': 0, 'outro': 0})
        d['ok' if r['status'] == 'ok' else 'nao' if r['status'] == 'nao_encontrada' else 'outro'] += 1
    linhas = sorted(por_uf.items(), key=lambda kv: -(kv[1]['ok'] + kv[1]['nao'] + kv[1]['outro']))
    print('por UF (ok/não-encontrada/outro):', flush=True)
    for uf, d in linhas:
        print(f'    {uf}: {d["ok"]}/{d["nao"]}/{d["outro"]}', flush=True)
    print('situação das notas ok:', dict(por_sit), flush=True)
    print(f'comparáveis (têm valor na fatura e na nota): {n_cmp}/{len(oks)}', flush=True)
    print(f'DIVERGÊNCIA de valor (>{VALOR_TOL_ABS} e >{VALOR_TOL_REL:.0%}): {n_div}', flush=True)
    if difs:
        difs_s = sorted(difs)
        import statistics
        print(f'  diff R$: min={difs_s[0]:.2f} mediana={statistics.median(difs_s):.2f} '
              f'p90={difs_s[int(len(difs_s)*0.9)]:.2f} max={difs_s[-1]:.2f}', flush=True)
        buckets = Counter('=0' if d < 0.01 else '<1' if d < 1 else '<10' if d < 10 else '<100' if d < 100 else '>=100' for d in difs)
        print('  faixas de diff:', dict(buckets), flush=True)

    if args.commit:
        n_ok, n_sem = gravar(res)
        print(f'\nGRAVADO no PROD: {n_ok} com dados + {n_sem} carimbadas sem dado (não encontradas).', flush=True)
    else:
        print('\n(dry-run — nada gravado. Use --commit para gravar.)', flush=True)


if __name__ == '__main__':
    main()
