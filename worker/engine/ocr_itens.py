# -*- coding: utf-8 -*-
"""OCR posicionado de PDF só imagem com RapidOCR (modelos do PaddleOCR em ONNX, CPU, gratuito).

Renderiza cada página (zoom 3 ≈ 216 dpi), reconhece as caixas de texto e devolve linhas posicionadas em pontos
do PDF no mesmo formato que identificacao.itens_do_pdf usa ({text, x, y, w, h, page}). Caixas vizinhas na mesma
linha são juntadas quando o espaço entre elas é pequeno (menor que 1,5 altura), para rótulos de várias palavras
("Data de Emissão:") ficarem num item só, como no liteparse; colunas de tabela ficam separadas.

No pipeline (PDF_PIPELINE_NO_OCR != 1) é o OCR das faturas sem camada de texto: identificacao.itens_do_pdf pede as
linhas posicionadas (etapas 1 e 2) e pdf_pipeline.extrair_ocr pede o texto corrido (itens da fatura pelo extrator_v2).
O resultado da última fatura fica em cache (sha1 do PDF), porque as duas chamadas e a medição pedem o mesmo PDF.
Sem o pacote (rapidocr_onnxruntime) as duas caem no Tesseract, como antes.

Uso:  python ocr_itens.py fatura.pdf [--json saida.json] [--paginas 3] [--zoom 3]
      python ocr_itens.py --lote pasta_pdfs pasta_json          (um JSON por PDF, nome = <pdf>.itens.json)
Como módulo:  itens, pw, ph = ocr_itens.itens_rapidocr(pdf_bytes, max_paginas)  → lista de dicts
              texto = ocr_itens.texto_rapidocr(pdf_bytes, max_paginas)           → linhas (uma por linha visual)
"""
from __future__ import annotations

import contextlib
import json
import os
import sys
from pathlib import Path

_ENGINES: dict = {}  # versão → motor carregado (o modo combo usa os dois na mesma fatura)
_CACHE: dict = {}  # sha1(pdf)[:16]:zoom → (itens, pw, ph, páginas lidas) da última fatura (uma entrada só)
MAX_PAGINAS = int(os.getenv("SURE_OCR_PAGINAS", "3"))
DESENTORTAR = os.getenv("SURE_OCR_DESENTORTAR", "1") != "0"  # escaneamento levemente torto: desgira as caixas
OCR_ULTIMA = os.getenv("SURE_OCR_ULTIMA", "1") != "0"  # lê também a última página (CPFL livre: medição no fim)


# 24/11/2026: versão do motor. "v4" = rapidocr_onnxruntime 1.4.4 (PP-OCRv4); "v6" = rapidocr 3.x (PP-OCRv6, padrão
# do pacote). Medido nas escaneadas do gabarito (números impressos lidos certo, 32 faturas): v4 245/310, v6 255/310,
# v6 25% mais rápido e separa as palavras (131 coladas × 1.380). "auto" = v6 se o pacote rapidocr 3 existir.
# 25/11/2026: "combo" = v4 principal + v6 de reserva só nos campos que o v4 deixou vazios e que uma conta confirma
# (ocr_combinado.py; o pdf_pipeline roda a leitura v6 em dryrun dentro de versao("v6")). Nas 50 escaneadas do
# gabarito: 597 → 639 certos, 12 → 12 errados.
VERSAO = os.getenv("SURE_OCR_VERSAO", "v4")


def combo() -> bool:
    return VERSAO == "combo"


@contextlib.contextmanager
def versao(v: str):
    """Troca a versão do motor dentro do bloco (o modo combo roda a leitura de reserva com v6)."""
    global VERSAO
    antes, VERSAO = VERSAO, v
    try:
        yield
    finally:
        VERSAO = antes


def _versao() -> str:
    if VERSAO == "combo":
        return "v4"
    if VERSAO != "auto":
        return VERSAO
    try:
        import rapidocr  # noqa: F401
        return "v6"
    except Exception:
        return "v4"


def disponivel() -> bool:
    """True se o pacote do motor escolhido importa (não carrega os modelos)."""
    try:
        if _versao() == "v6" or VERSAO == "combo":
            import rapidocr  # noqa: F401
        if _versao() == "v4":
            import rapidocr_onnxruntime  # noqa: F401
        return True
    except Exception:
        return False


class _MotorV6:
    """rapidocr 3.x com a mesma assinatura do 1.4.4: motor(img) → ([(caixa 4×2, texto, score)], tempo)."""

    def __init__(self):
        from rapidocr import RapidOCR
        self.eng = RapidOCR(params={"Global.log_level": "warning"})

    def __call__(self, img):
        r = self.eng(img)
        if r is None or r.boxes is None or r.txts is None:
            return [], None
        return [(b.tolist(), t, float(s)) for b, t, s in zip(r.boxes, r.txts, r.scores)], getattr(r, "elapse", None)


def _motor():
    v = _versao()
    if v not in _ENGINES:
        if v == "v6":
            _ENGINES[v] = _MotorV6()
        else:
            from rapidocr_onnxruntime import RapidOCR
            _ENGINES[v] = RapidOCR()
    return _ENGINES[v]


def itens_rapidocr(pdf_bytes: bytes, max_paginas: int = 3, zoom: float = 3.0) -> tuple[list[dict], float, float]:
    """OCR de até max(max_paginas, MAX_PAGINAS) páginas, uma vez por PDF: a identificação pede 2 páginas, a medição e o
    texto corrido pedem 3 — o cache guarda o lote maior e devolve só as páginas pedidas."""
    import hashlib
    chave = hashlib.sha1(pdf_bytes).hexdigest()[:16] + f":{zoom:g}:{_versao()}"
    pags = max(int(max_paginas), MAX_PAGINAS)
    ent = _CACHE.get(chave)
    if ent is None or ent[3] < pags:
        itens, pw, ph = _itens_rapidocr(pdf_bytes, pags, zoom)
        for k in [k for k in _CACHE if k.split(":")[0] != chave.split(":")[0]]:  # só a fatura atual (as 2 versões)
            del _CACHE[k]
        ent = _CACHE[chave] = ([dict(i) for i in itens], pw, ph, pags)
    # a última página (lida além do lote, ver _itens_rapidocr) só vai para quem pede o lote inteiro (medição e texto
    # corrido); a identificação, que pede 2 páginas, continua só com o começo da fatura
    return [dict(i) for i in ent[0] if i["page"] < max_paginas or (max_paginas >= MAX_PAGINAS and i["page"] >= ent[3])],         ent[1], ent[2]


def texto_rapidocr(pdf_bytes: bytes, max_paginas: int = 3) -> list[str]:
    """Texto corrido do OCR: uma string por linha visual (itens da mesma linha, em ordem de x, separados por
    dois espaços), página a página — o que o pdf_pipeline guarda em texto_ocr e o extrator_v2 lê."""
    itens, _, _ = itens_rapidocr(pdf_bytes, max_paginas)
    linhas: list[str] = []
    atual: list[dict] = []
    for it in sorted(itens, key=lambda i: (i["page"], i["y"], i["x"])):
        if atual and atual[0]["page"] == it["page"] and abs(atual[0]["y"] - it["y"]) <= max(atual[0]["h"], it["h"]) * 0.6:
            atual.append(it)
        else:
            if atual:
                linhas.append("  ".join(i["text"] for i in sorted(atual, key=lambda i: i["x"])))
            atual = [it]
    if atual:
        linhas.append("  ".join(i["text"] for i in sorted(atual, key=lambda i: i["x"])))
    return linhas


# Leituras extras de um quadro (ocr_reforco.py): mesma região com zoom e tratamento de imagem diferentes. Cada uma
# erra em lugares diferentes (dígito colado, ruído do scanner, traço fino); a conta da fatura escolhe a que fecha.
VARIANTES = [(6.0, None), (8.0, None), (5.0, "contraste"), (6.0, "binaria"), (7.0, "nitida")]


def _tratar(img, modo: str | None):
    """Tratamento da imagem antes do reconhecimento. Nunca altera a geometria (as coordenadas continuam valendo)."""
    if not modo:
        return img
    import cv2
    import numpy as np
    cinza = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    if modo == "contraste":  # equalização local: scanner claro/escuro, fundo colorido
        out = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply(cinza)
    elif modo == "binaria":  # preto e branco adaptativo: fundo com cor/sombra do scanner
        out = cv2.adaptiveThreshold(cinza, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 15)
    elif modo == "nitida":  # realce de borda: dígitos borrados/colados
        borrada = cv2.GaussianBlur(cinza, (0, 0), 1.2)
        out = cv2.addWeighted(cinza, 1.7, borrada, -0.7, 0)
    else:
        return img
    return np.ascontiguousarray(cv2.cvtColor(out, cv2.COLOR_GRAY2RGB))


def itens_recorte(pdf_bytes: bytes, pagina: int, caixa: tuple[float, float, float, float], zoom: float = 6.0,
                  modo: str | None = None) -> list[dict]:
    """Segunda leitura de um quadro: recorta (x0, y0, x1, y1) em pontos do PDF, renderiza só ali em zoom alto e
    reconhece de novo. Devolve itens no mesmo formato, já em coordenadas da página. Usado por ocr_reforco.py
    nos quadros (medição, tributos) que a leitura da página inteira não fechou. `modo` = tratamento da imagem
    (None, "contraste", "binaria", "nitida") — ver VARIANTES."""
    import fitz
    import numpy as np
    d = fitz.open(stream=pdf_bytes, filetype="pdf")
    if d.is_encrypted and not d.authenticate(""):
        return []
    if pagina >= len(d):
        return []
    pg = d[pagina]
    x0, y0, x1, y1 = caixa
    clip = fitz.Rect(max(0, x0), max(0, y0), min(pg.rect.width, x1), min(pg.rect.height, y1))
    if clip.is_empty or clip.width < 20 or clip.height < 8:
        return []
    pix = pg.get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=clip)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    if pix.n == 4:
        img = img[:, :, :3]
    try:
        img = _tratar(img, modo)
    except Exception:  # sem cv2: segue com a imagem original
        pass
    res, _ = _motor()(img)
    caixas = []
    for box, texto, score in (res or []):
        xs = [p[0] for p in box]
        ys = [p[1] for p in box]
        t = (texto or "").strip()
        if t:
            caixas.append({"text": t, "x": clip.x0 + min(xs) / zoom, "y": clip.y0 + min(ys) / zoom,
                           "w": (max(xs) - min(xs)) / zoom, "h": (max(ys) - min(ys)) / zoom, "score": float(score), "page": pagina})
    caixas.sort(key=lambda c: (round(c["y"] / 3), c["x"]))
    itens: list[dict] = []
    for c in caixas:
        u = itens[-1] if itens else None
        if u and abs(u["y"] - c["y"]) <= max(u["h"], c["h"]) * 0.6 and 0 <= c["x"] - (u["x"] + u["w"]) < 1.5 * max(u["h"], c["h"]):
            u["text"] = u["text"] + " " + c["text"]
            u["w"] = (c["x"] + c["w"]) - u["x"]
            u["h"] = max(u["h"], c["h"])
            u["y"] = min(u["y"], c["y"])
        else:
            itens.append(dict(c))
    return itens


def endireitar(pdf_bytes: bytes, max_paginas: int = 3) -> bytes:
    """PDF escaneado com página deitada (EDP SP 359348: o OCR lia a fatura de lado e gravava um total 166,68 onde a
    fatura diz 10.920,94). Um OCR rápido por página; se a maioria das caixas de texto é vertical, testa a página
    girada 90° nos dois sentidos e fica com a de maior confiança. Devolve o PDF com a rotação corrigida (/Rotate),
    para o OCR, os recortes do reforço e as imagens verem a página em pé. Sem RapidOCR ou sem página deitada,
    devolve os mesmos bytes."""
    try:
        import fitz
        import numpy as np
        motor = _motor()
    except Exception:  # noqa: BLE001
        return pdf_bytes

    def caixas(img) -> list[tuple[float, float, float]]:
        res, _ = motor(img)
        out = []
        for box, texto, score in (res or []):
            if len((texto or "").strip()) < 4:
                continue
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            out.append((max(xs) - min(xs), max(ys) - min(ys), float(score)))
        return out

    try:
        d = fitz.open(stream=pdf_bytes, filetype="pdf")
        mudou = False
        for pi, pg in enumerate(d):
            if pi >= max_paginas:
                break
            pix = pg.get_pixmap(matrix=fitz.Matrix(1.0, 1.0))
            img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)[:, :, :3]
            bx = caixas(img)
            if len(bx) < 10 or sum(1 for w, h, _ in bx if h > 1.5 * w) < 0.6 * len(bx):
                continue
            melhor = None
            for k, rot in ((1, 270), (3, 90)):  # np.rot90 k=1 = anti-horário = /Rotate 270
                b2 = caixas(np.ascontiguousarray(np.rot90(img, k)))
                pont = sum(s for w, h, s in b2 if w >= h)
                if melhor is None or pont > melhor[0]:
                    melhor = (pont, rot)
            pg.set_rotation((pg.rotation + melhor[1]) % 360)
            mudou = True
        return d.tobytes() if mudou else pdf_bytes
    except Exception:  # noqa: BLE001
        return pdf_bytes


def _desentortar(res, largura: float, altura: float):
    """28/11/2026 (Enel SP 600636 −1,8°, 600637 −1,3°): escaneamento levemente torto — as linhas da tabela de medição
    descem ao longo da página e o agrupamento por y mistura uma linha com a de cima/baixo ("ENRG ATV" de uma, números
    da outra). O OCR já lê cada caixa inclinada; basta desgirar as COORDENADAS em torno do centro. O ângulo é a
    mediana da borda de cima das caixas largas; só corrige com ≥ 15 caixas, 0,5° ≤ |ângulo| ≤ 5° e caixas
    concordando (p25–p75 < 0,6°). Devolve a função que leva um ponto (x, y) à página reta, ou None."""
    import math
    import statistics
    angs = []
    for box, _t, _s in res:
        (x0, y0), (x1, y1) = box[0], box[1]
        if x1 - x0 > 0.08 * largura:
            angs.append(math.degrees(math.atan2(y1 - y0, x1 - x0)))
    if len(angs) < 15:
        return None
    q = statistics.quantiles(angs, n=4)
    teta = statistics.median(angs)
    if not (0.5 <= abs(teta) <= 5.0) or q[2] - q[0] >= 0.6:
        return None
    t = math.radians(teta)
    c, s = math.cos(t), math.sin(t)
    cx, cy = largura / 2.0, altura / 2.0

    def des(p):
        dx, dy = p[0] - cx, p[1] - cy
        return (cx + dx * c + dy * s, cy - dx * s + dy * c)
    return des


def _itens_rapidocr(pdf_bytes: bytes, max_paginas: int, zoom: float) -> tuple[list[dict], float, float]:
    import fitz
    import numpy as np
    d = fitz.open(stream=pdf_bytes, filetype="pdf")
    if d.is_encrypted and not d.authenticate(""):
        raise ValueError("PDF protegido por senha")
    motor = _motor()
    itens: list[dict] = []
    pw, ph = 0.0, 0.0
    # 28/11/2026 (CPFL livre 356855, 6 páginas): a tabela "DADOS DE LEITURA" e a demanda contratada ficam na última
    # página com conteúdo (a 5ª; a 6ª é verso em branco), fora das 3 primeiras — o OCR nunca lia a medição. Lê também
    # essa página quando passa do lote.
    paginas = list(range(min(max_paginas, d.page_count)))
    if OCR_ULTIMA and d.page_count > max_paginas:
        for pi in range(d.page_count - 1, max_paginas - 1, -1):
            pg = d[pi]
            if pg.get_images() or pg.get_drawings() or pg.get_text().strip():
                paginas.append(pi)
                break
    for pi in paginas:
        pg = d[pi]
        if pi == 0:
            pw, ph = float(pg.rect.width), float(pg.rect.height)
        pix = pg.get_pixmap(matrix=fitz.Matrix(zoom, zoom))
        img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
        if pix.n == 4:
            img = img[:, :, :3]
        res, _ = motor(img)
        des = _desentortar(res or [], img.shape[1], img.shape[0]) if DESENTORTAR else None
        caixas = []
        for box, texto, score in (res or []):
            if des:
                box = [des(p) for p in box]
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            x0, x1, y0, y1 = min(xs) / zoom, max(xs) / zoom, min(ys) / zoom, max(ys) / zoom
            t = (texto or "").strip()
            if t:
                caixas.append({"text": t, "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "score": float(score)})
        # junta caixas vizinhas na mesma linha (gap < 1,5 × altura) — rótulos de várias palavras
        caixas.sort(key=lambda c: (round(c["y"] / 3), c["x"]))
        for c in caixas:
            u = itens[-1] if itens and itens[-1]["page"] == pi else None
            if u and abs(u["y"] - c["y"]) <= max(u["h"], c["h"]) * 0.6 and 0 <= c["x"] - (u["x"] + u["w"]) < 1.5 * max(u["h"], c["h"]):
                u["text"] = u["text"] + " " + c["text"]
                u["w"] = (c["x"] + c["w"]) - u["x"]
                u["h"] = max(u["h"], c["h"])
                u["y"] = min(u["y"], c["y"])
            else:
                itens.append({"text": c["text"], "x": c["x"], "y": c["y"], "w": c["w"], "h": c["h"], "page": pi})
    return itens, pw, ph


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    if argv[0] == "--lote":
        origem, destino = Path(argv[1]), Path(argv[2])
        destino.mkdir(parents=True, exist_ok=True)
        import hashlib
        for p in sorted(origem.glob("*.pdf")):
            try:
                b = p.read_bytes()
                itens, pw, ph = itens_rapidocr(b, int(_arg(argv, "--paginas", 3)))
                conteudo = json.dumps({"pw": pw, "ph": ph, "itens": itens}, ensure_ascii=False)
                (destino / (p.name + ".itens.json")).write_text(conteudo, encoding="utf-8")
                # cópia pelo hash do PDF: identificacao.itens_do_pdf acha pelo conteúdo (SURE_ITENS_OCR_DIR)
                (destino / (hashlib.sha1(b).hexdigest()[:16] + ".itens.json")).write_text(conteudo, encoding="utf-8")
                print(f"{p.name}: {len(itens)} itens", flush=True)
            except Exception as e:  # noqa: BLE001
                print(f"{p.name}: ERRO {e}", flush=True)
        return 0
    pdf = Path(argv[0]).read_bytes()
    itens, pw, ph = itens_rapidocr(pdf, int(_arg(argv, "--paginas", 3)), float(_arg(argv, "--zoom", 3)))
    saida = _arg(argv, "--json")
    if saida:
        Path(saida).write_text(json.dumps({"pw": pw, "ph": ph, "itens": itens}, ensure_ascii=False), encoding="utf-8")
    for i in itens:
        print(f"p{i['page'] + 1} y={i['y']:6.1f} x={i['x']:6.1f} h={i['h']:4.1f} | {i['text'][:90]}")
    return 0


def _arg(argv, nome, default=None):
    return argv[argv.index(nome) + 1] if nome in argv and argv.index(nome) + 1 < len(argv) else default


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
