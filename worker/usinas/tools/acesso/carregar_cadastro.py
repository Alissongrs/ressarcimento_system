# -*- coding: utf-8 -*-
"""Ingestão do cadastro das usinas: scrape (cadastro_vps.py) -> normaliza -> grava no banco.

Grava SÓ as colunas novas de DM_USINAS (datas/flags/ligacao_ancora) + DM_USINAS_DOCUMENTOS (anexos).
Não toca nas colunas curadas (nome, distribuidora, cidade, uf, mwp, ...). Idempotente.

Fluxo:
  1) monta o alvo a partir de DM_USINAS (id_usina, nome); filtros --ids / --limite
  2) chama cadastro_vps.py (login Thopen + coleta_cadastro.js) -> saida.json
     (ou pula o scrape com --saida-scrape <json> já pronto, p/ teste/replay)
  3) normaliza datas (dd/mm/aaaa->DATE; COD mm/aaaa fica string; âncora = menor entre COD/COD Atual/Usina Full)
  4) DRY-RUN por padrão (resumo); --aplicar grava (UPDATE DM_USINAS + UPSERT DM_USINAS_DOCUMENTOS)

Uso:
  python -I -X utf8 carregar_cadastro.py [--ids 1,22] [--limite N] [--saida-scrape f.json] [--aplicar]
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
from datetime import date, datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.normpath(os.path.join(AQUI, '..', '..', '..', 'engine'))
for p in (AQUI, ENGINE):
    if p not in sys.path:
        sys.path.insert(0, p)
import db_env  # noqa: E402


# ---------- conexão (pymysql ou mysql.connector) ----------
def conectar():
    db_env.carregar_env()
    cfg = db_env.dsn_para_dict(os.environ.get('DB_APP_URL', ''))
    if not cfg:
        raise SystemExit('DB_APP_URL ausente/invalida no backend/.env')
    try:
        import pymysql
        return pymysql.connect(host=cfg['host'], port=cfg['port'], user=cfg['user'],
                               password=cfg['password'], database=cfg['database'],
                               charset='utf8mb4', autocommit=False), cfg
    except Exception:
        import mysql.connector
        return mysql.connector.connect(host=cfg['host'], port=cfg['port'], user=cfg['user'],
                                       password=cfg['password'], database=cfg['database'],
                                       charset='utf8mb4', use_pure=True, ssl_disabled=True,
                                       autocommit=False), cfg


# ---------- normalização ----------
def _date_br(s):
    s = (s or '').strip()
    if len(s) == 10 and s[2] == '/' and s[5] == '/':
        try:
            return datetime.strptime(s, '%d/%m/%Y').date()
        except ValueError:
            return None
    return None


def _cod_date(s):
    """COD 'mm/aaaa' -> date(aaaa, mm, 1) (p/ a âncora)."""
    s = (s or '').strip()
    if len(s) == 7 and s[2] == '/':
        try:
            return date(int(s[3:]), int(s[:2]), 1)
        except ValueError:
            return None
    return None


def _dt_br(s):
    """Anexo 'dd/mm/aaaa, HH:MM:SS' (ou só data) -> datetime/None."""
    s = (s or '').strip().replace(',', ' ')
    for fmt in ('%d/%m/%Y %H:%M:%S', '%d/%m/%Y %H:%M', '%d/%m/%Y'):
        try:
            return datetime.strptime(' '.join(s.split()), fmt)
        except ValueError:
            continue
    return None


def _sim_nao(s):
    s = (s or '').strip().lower()
    return 'Sim' if s == 'sim' else ('Não' if s in ('não', 'nao') else None)


def normalizar(reg):
    """campos crus do scrape -> dict pronto p/ UPDATE em DM_USINAS."""
    c = reg.get('campos') or {}
    def g(k):
        v = (c.get(k) or '').strip()
        return v or None
    cod, cod_at, full = g('COD'), g('COD Atual'), _date_br(c.get('Data Usina Full'))
    candidatos = [d for d in (_cod_date(cod), _cod_date(cod_at), full) if d]
    ancora = min(candidatos) if candidatos else None
    return {
        'num_uc_ug': g('Num. UC/UG'),
        'apelido': g('Usina (UC/UG) - Apelido'),
        'empresa_cnpj': g('Empresa (CNPJ)'),
        'conectada': _sim_nao(c.get('Conectada')),
        'construida': _sim_nao(c.get('Usina construída')),
        'cod_pre_dd': g('COD Pré DD'),
        'cod': cod,
        'cod_atual': cod_at,
        'data_usina_full': full,
        'data_handover': _date_br(c.get('Data Handover')),
        'data_closing': _date_br(c.get('Data Closing')),
        'data_construcao': _date_br(c.get('Data construção')),
        'data_obra_rede': _date_br(c.get('Data Obra de Rede')),
        'obra_rede_realizado': 1 if c.get('_obra_realizada') else 0,
        'data_inicio_automatizacao': _date_br(c.get('Data Início automatização')),
        'ligacao_ancora': ancora,
    }


COLS = ['num_uc_ug', 'apelido', 'empresa_cnpj', 'conectada', 'construida', 'cod_pre_dd', 'cod',
        'cod_atual', 'data_usina_full', 'data_handover', 'data_closing', 'data_construcao',
        'data_obra_rede', 'obra_rede_realizado', 'data_inicio_automatizacao', 'ligacao_ancora']


# ---------- alvo ----------
def montar_alvo(conn, ids, limite):
    cur = conn.cursor()
    sql = "SELECT id_usina, nome FROM DM_USINAS WHERE id_usina IS NOT NULL AND nome IS NOT NULL"
    args = []
    if ids:
        sql += " AND id_usina IN (%s)" % ','.join(['%s'] * len(ids))
        args += ids
    sql += " ORDER BY id_usina"
    if limite:
        sql += " LIMIT %s"
        args.append(limite)
    cur.execute(sql, args)
    alvo = [{'id': r[0], 'nome': r[1]} for r in cur.fetchall()]
    cur.close()
    return alvo


def rodar_scrape(alvo):
    tmp = tempfile.mkdtemp(prefix='cadastro_')
    fa, fs = os.path.join(tmp, 'alvo.json'), os.path.join(tmp, 'saida.json')
    json.dump(alvo, open(fa, 'w', encoding='utf-8'), ensure_ascii=False)
    cmd = [sys.executable, '-I', '-X', 'utf8', os.path.join(AQUI, 'cadastro_vps.py'), fa, fs]
    print('scrape:', ' '.join(cmd))
    subprocess.run(cmd, check=True)
    return json.load(open(fs, encoding='utf-8'))


# ---------- gravação ----------
def aplicar(conn, res):
    cur = conn.cursor()
    up_set = ', '.join(f'{c}=%s' for c in COLS) + ', cadastro_atualizado_em=%s'
    sql_up = f'UPDATE DM_USINAS SET {up_set} WHERE id_usina=%s'
    sql_anx = ("INSERT INTO DM_USINAS_DOCUMENTOS (id_usina, nome_arquivo, tipo_arquivo, data_upload, url_download, coletado_em) "
               "VALUES (%s,%s,%s,%s,%s,%s) "
               "ON DUPLICATE KEY UPDATE tipo_arquivo=VALUES(tipo_arquivo), data_upload=VALUES(data_upload), "
               "url_download=VALUES(url_download), coletado_em=VALUES(coletado_em)")
    agora = datetime.now()
    n_us = n_anx = 0
    for reg in res.values():
        if reg.get('erro') or not reg.get('campos'):
            continue
        d = normalizar(reg)
        cur.execute(sql_up, [d[c] for c in COLS] + [agora, reg['id']])
        n_us += 1
        for a in reg.get('anexos', []):
            nome = (a.get('nome') or '').strip()
            if not nome:
                continue
            cur.execute(sql_anx, (reg['id'], nome[:400], (a.get('tipo') or '')[:120] or None,
                                  _dt_br(a.get('data')), (a.get('url') or None), agora))
            n_anx += 1
    conn.commit()
    cur.close()
    return n_us, n_anx


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ids', help='lista de id_usina, ex: 1,22')
    ap.add_argument('--limite', type=int)
    ap.add_argument('--saida-scrape', help='json já coletado (pula o scrape)')
    ap.add_argument('--aplicar', action='store_true', help='grava no banco (padrão: dry-run)')
    args = ap.parse_args()

    conn, cfg = conectar()
    print(f"Alvo DB: {cfg['user']}@{cfg['host']}/{cfg['database']}")

    if args.saida_scrape:
        res = json.load(open(args.saida_scrape, encoding='utf-8'))
    else:
        ids = [int(x) for x in args.ids.split(',')] if args.ids else None
        alvo = montar_alvo(conn, ids, args.limite)
        print(f'alvo: {len(alvo)} usina(s)')
        if not alvo:
            raise SystemExit('alvo vazio')
        res = rodar_scrape(alvo)

    oks = [r for r in res.values() if r.get('campos') and not r.get('erro')]
    print(f'coletadas: {len(res)} | com cadastro: {len(oks)} | anexos: {sum(len(r.get("anexos",[])) for r in res.values())}')
    for r in oks[:3]:
        d = normalizar(r)
        print(f"  [{r['id']}] {r['nome']}: conectada={d['conectada']} cod_atual={d['cod_atual']} "
              f"usina_full={d['data_usina_full']} obra_rede={d['data_obra_rede']} ancora={d['ligacao_ancora']} "
              f"anexos={len(r.get('anexos', []))}")

    if args.aplicar:
        n_us, n_anx = aplicar(conn, res)
        print(f'APLICADO: {n_us} usina(s) atualizada(s), {n_anx} anexo(s) gravado(s).')
    else:
        print('DRY-RUN (nada gravado). Use --aplicar para gravar.')
    conn.close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
