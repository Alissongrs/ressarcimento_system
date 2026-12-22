# -*- coding: utf-8 -*-
"""Receptor local dos zips da Claro (porta 8801) — ponte entre a extensão do SURE e o consumidor.

A extensão (módulo Claro) baixa cada zip do portal PDP e manda em partes para cá:
  POST /?f=<nome.zip>&mode=start      → cria o arquivo vazio
  POST /?f=<nome.zip>                 → acrescenta a parte (corpo binário)
  POST /?f=<nome.zip>&mode=done       → grava <nome.zip>.rdy com o tamanho final (o consumidor pega)
  GET  /?stat                         → {"pending": zips na fila, "freeGB": espaço livre}
  GET  /?feitos                       → {"feitos": [seq...], "fila": [seq...], "ultimo": seq} — lotes já
                                         processados (pasta done/) e os que estão na fila
Mesmo protocolo do recv3.py do backfill de agosto (compatível). Só escuta em 127.0.0.1.
"""
import glob
import http.server
import json
import os
import re
import shutil
import socketserver
import threading
from urllib.parse import parse_qs, urlparse

ROOT = os.environ.get("CLARO_ROOT", r"C:\claro_bf")
DONE = os.path.join(ROOT, "done")
os.makedirs(DONE, exist_ok=True)
LOCK = threading.Lock()
RE_SEQ = re.compile(r"_(\d{6,})\.zip")


def seqs_fila():
    out = set()
    for f in glob.glob(os.path.join(ROOT, "*.zip*")):
        m = RE_SEQ.search(os.path.basename(f))
        if m:
            out.add(m.group(1))
    return sorted(out)


def seqs_feitos():
    return sorted(n for n in os.listdir(DONE) if re.fullmatch(r"\d{6,}", n))


class H(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def _p(self, q):
        nome = os.path.basename(q.get("f", ["_x"])[0])
        if not re.fullmatch(r"[\w.\-]+", nome):
            nome = "_invalido"
        return os.path.join(ROOT, nome)

    def _reply(self, txt, tipo="text/plain"):
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", tipo)
        self.end_headers()
        self.wfile.write(str(txt).encode())

    def do_GET(self):
        q = parse_qs(urlparse(self.path).query, keep_blank_values=True)
        if "stat" in q:
            free = shutil.disk_usage(ROOT).free
            pend = len(glob.glob(os.path.join(ROOT, "*.zip")))
            return self._reply(json.dumps({"pending": pend, "freeGB": round(free / 1073741824, 1)}), "application/json")
        if "feitos" in q:
            f = seqs_feitos()
            return self._reply(json.dumps({"feitos": f, "fila": seqs_fila(), "ultimo": f[-1] if f else ""}), "application/json")
        p = self._p(q)
        return self._reply(os.path.getsize(p) if os.path.exists(p) else -1)

    def do_POST(self):
        q = parse_qs(urlparse(self.path).query)
        p = self._p(q)
        mode = q.get("mode", [""])[0]
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n) if n else b""
        with LOCK:
            if mode == "start":
                open(p, "wb").close()
            elif mode == "done":
                sz = os.path.getsize(p) if os.path.exists(p) else -1
                open(p + ".rdy", "w").write(str(sz))
            elif mode == "signal":
                open(p, "w").write("ok")
            else:
                with open(p, "ab") as fh:
                    fh.write(body)
            sz = os.path.getsize(p) if os.path.exists(p) else -1
        self._reply(sz)

    def log_message(self, *a):
        pass


class TS(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    with TS(("127.0.0.1", 8801), H) as s:
        print("recv_claro em 127.0.0.1:8801 ->", ROOT, flush=True)
        s.serve_forever()
