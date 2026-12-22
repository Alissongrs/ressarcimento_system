# -*- coding: utf-8 -*-
"""Grava o link do Google Drive nas faturas Claro recém-extraídas.

Entrada: o mapa do `rclone lsf -R --files-only --format ip --separator "|"` de uma pasta gdrive:Faturas/sp_<seq>
(linhas "<id do arquivo no Drive>|<caminho>"). Casa pelo nome do PDF (arquivo_origem) e preenche
FATURA_CLARO_DADOS_EXTRAIDOS.link = https://drive.google.com/file/d/<id>/view — só onde link IS NULL
(idempotente; nunca troca um link já gravado). Olha só a janela das linhas mais novas (id alto), que é
onde a extração acabou de inserir.

Uso: python claro_link_od.py <mapa.txt> [--apply] [--janela 400000]
Sem --apply só conta (dry-run). Imprime "[UPDATE] afetadas: N" (o consumidor lê essa linha).
Recriado em 04/11/2026 (a versão original ficou numa pasta temporária apagada).
"""
import os
import re
import sys

import pymysql


def _env():
    d = os.path.dirname(os.path.abspath(__file__))
    for _ in range(6):
        p = os.path.join(d, "backend", ".env")
        if os.path.exists(p):
            env = {}
            for ln in open(p, encoding="utf-8", errors="ignore"):
                ln = ln.strip()
                if "=" in ln and not ln.startswith("#"):
                    k, v = ln.split("=", 1)
                    env[k.strip()] = v.strip().strip('"').strip("'")
            return env
        d = os.path.dirname(d)
    raise SystemExit("backend/.env não encontrado")


def _conn():
    url = _env()["DB_APP_URL"]
    cred, resto = url.rsplit("@", 1)
    user, pw = cred.split(":", 1)
    m = re.match(r"tcp\(([^:)]+):?(\d*)\)/([^?]+)", resto)
    host, port, db = m.groups()
    return pymysql.connect(host=host, port=int(port or 3306), user=user, password=pw, database=db,
                           charset="utf8mb4", autocommit=False)


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    mapa, aplicar = sys.argv[1], "--apply" in sys.argv
    janela = 400000
    if "--janela" in sys.argv:
        janela = int(sys.argv[sys.argv.index("--janela") + 1])
    ids_drive = {}
    for ln in open(mapa, encoding="utf-8", errors="ignore"):
        ln = ln.strip()
        if "|" not in ln:
            continue
        gid, caminho = ln.split("|", 1)
        nome = os.path.basename(caminho)
        if gid and nome.lower().endswith(".pdf"):
            ids_drive[nome] = gid
    print(f"mapa: {len(ids_drive)} PDFs no Drive", flush=True)
    if not ids_drive:
        print("[UPDATE] afetadas: 0")
        return
    cn = _conn()
    with cn.cursor() as cur:
        cur.execute("SELECT MAX(id) FROM FATURA_CLARO_DADOS_EXTRAIDOS")
        mx = cur.fetchone()[0] or 0
        cur.execute("SELECT id, arquivo_origem FROM FATURA_CLARO_DADOS_EXTRAIDOS WHERE id > %s AND link IS NULL",
                    (mx - janela,))
        alvo = [(i, a) for i, a in cur.fetchall() if a in ids_drive]
    print(f"sem link na janela (id > {mx - janela}) e no mapa: {len(alvo)}", flush=True)
    if not aplicar:
        print("[DRY] nada gravado (use --apply)")
        return
    n = 0
    with cn.cursor() as cur:
        for k in range(0, len(alvo), 500):
            lote = alvo[k:k + 500]
            cur.executemany(
                "UPDATE FATURA_CLARO_DADOS_EXTRAIDOS SET link=%s WHERE id=%s AND link IS NULL",
                [(f"https://drive.google.com/file/d/{ids_drive[a]}/view", i) for i, a in lote])
            n += cur.rowcount
            cn.commit()
    print(f"[UPDATE] afetadas: {n}")


if __name__ == "__main__":
    main()
