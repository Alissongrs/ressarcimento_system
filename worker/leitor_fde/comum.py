"""Peças comuns dos leitores próprios da FDE (faturas de energia). Só usa o texto embutido do PDF e a posição das
palavras: não usa OCR, nem modelo de linguagem, nem rede. Não depende dos leitores das usinas.

Todo leitor devolve o mesmo dicionário (ver `vazio`). Nada é calculado aqui: só o que está impresso.
"""
import re
import unicodedata

MESES = {'JAN': 1, 'FEV': 2, 'MAR': 3, 'ABR': 4, 'MAI': 5, 'JUN': 6,
         'JUL': 7, 'AGO': 8, 'SET': 9, 'OUT': 10, 'NOV': 11, 'DEZ': 12}
RE_NUM = re.compile(r'^-?\d[\d.]*(,\d+)?-?$')


class P:
    """Palavra com a caixa na página."""
    __slots__ = ('x0', 'y0', 'x1', 'y', 't')

    def __init__(self, x0, y0, x1, y1, t):
        self.x0, self.y0, self.x1, self.y, self.t = x0, y0, x1, y1, t


def palavras(pag):
    return [P(w[0], w[1], w[2], w[3], w[4]) for w in pag.get_text('words')]


def plano(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s or '') if unicodedata.category(c) != 'Mn')
    return re.sub(r'\s+', ' ', s).strip().upper()


def e_num(t):
    return bool(RE_NUM.match(t))


def num(t):
    """'1.234,56' → 1234.56 · '20,66-' → -20.66 · '0.96' → 0.96 · '7.800' → 7800. Vírgula é sempre decimal; ponto
    só é decimal quando não separa grupos de três algarismos."""
    if t is None:
        return None
    s = t.replace('%', '').replace('R$', '').strip()
    neg = s.startswith('-') or s.endswith('-')
    s = s.strip('-')
    if not re.fullmatch(r'\d[\d.]*(,\d+)?', s):
        return None
    if ',' in s:
        s = s.replace('.', '').replace(',', '.')
    elif re.fullmatch(r'\d+(\.\d{3})+', s):
        s = s.replace('.', '')
    elif s.count('.') > 1:
        return None
    v = float(s)
    return -v if neg else v


def data(t):
    m = re.search(r'(\d\d)/(\d\d)/(\d{4})', t or '')
    return f'{m[3]}-{m[2]}-{m[1]}' if m else None


def txt(ws):
    return ' '.join(w.t for w in sorted(ws, key=lambda w: w.x0))


def linhas(ws, tol=2.2):
    """Agrupa pela base da palavra; devolve [(y, palavras em ordem de x)]."""
    out = []
    for w in sorted(ws, key=lambda w: w.y):
        if out and w.y - out[-1][0] <= tol:
            out[-1][1].append(w)
        else:
            out.append([w.y, [w]])
    return [(y, sorted(g, key=lambda w: w.x0)) for y, g in out]


def colunas(ws, anc, tol):
    """Põe cada número na coluna cuja borda direita é a mais próxima. Duas palavras na mesma coluna = coluna ambígua
    (vai para '_conflito'), nunca se escolhe uma."""
    out = {}
    for w in ws:
        k = min(anc, key=lambda c: abs(anc[c] - w.x1))
        if abs(anc[k] - w.x1) > tol:
            out.setdefault('_fora', []).append(w.t)
        elif k in out:
            out.setdefault('_conflito', []).append(w.t)
        else:
            out[k] = w.t
    return out


def perto(ws, y, x0, x1, tol=3.5, teste=e_num):
    """Palavra de [x0, x1) cuja base está mais perto de y."""
    c = [w for w in ws if x0 <= w.x0 < x1 and abs(w.y - y) <= tol and teste(w.t)]
    return min(c, key=lambda w: abs(w.y - y)) if c else None


def vazio(layout):
    return {'layout': layout, 'grupo': None, 'subgrupo': None, 'classificacao': None, 'ucs': [], 'mes': None,
            'vencimento': None, 'total': None, 'total_mascarado': False, 'emissao': None, 'nf': None, 'chave': None,
            'leitura_anterior': None, 'leitura_atual': None, 'dias': None, 'itens': [], 'subtotais': [],
            'medicoes': [], 'tributos': {}, 'historico': [], 'historico_meses_impressos': 0, 'contratada': {},
            'perda_pct': None, 'medidor': None, 'avisos': []}


def item(desc, unid, c, **k):
    return {'desc': desc, 'unid': unid, 'quant': num(c.get('quant')), 'preco': num(c.get('preco')),
            'valor': num(c.get('valor')), 'base': num(c.get('base')), 'aliq': num(c.get('aliq')),
            'icms': num(c.get('icms')), 'pis': num(c.get('pis')), 'cofins': num(c.get('cofins')),
            'tarifa': num(c.get('tarifa')), 'impresso': {a: b for a, b in c.items() if not a.startswith('_')},
            'problema': {a: b for a, b in c.items() if a.startswith('_')} or None, **k}
