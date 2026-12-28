"""Leitor próprio da CPFL Piratininga (DANF3E A4, 2026) para a FDE: grupo B (1 a 3 páginas) e grupo A (3 a 4).

O papel é timbrado: os títulos das colunas são desenho, não texto. Por isso as colunas vêm da borda direita dos números
e os quadros são achados pelo conteúdo (linha do medidor, linha da nota fiscal), e não por altura fixa — a altura muda
entre grupo A e grupo B e entre faturas com muitos lançamentos.
"""
import re

from .comum import MESES, colunas, data, e_num, item, linhas, num, palavras, perto, plano, txt, vazio

NOME = 'cpfl_piratininga_fde_v1'
CNPJ = '04172213000151'
COL = {'quant': 194, 'tarifa': 234, 'preco': 274, 'valor': 308, 'base': 337.5, 'aliq': 359, 'icms': 387.5,
       'pis': 416.5, 'cofins': 445.5}
MED = {'ant': 176, 'atu': 204, 'k': 231, 'consumo': 259}
M3 = '|'.join(MESES)
RE_UC = r'\d{1,3}(?:\.\d{3})+-\d\d|\d{8,12}'


def detecta(t):
    m = re.search(r'\b(\d{44})\b', t)
    return 'DANF3E' in t and bool(m) and m[1][6:20] == CNPJ


def ler(doc):
    r = vazio(NOME)
    pags = [palavras(p) for p in doc]
    frente = [t for t in pags if any(w.t.startswith('Classificação') for w in t)]
    if not frente:
        r['avisos'].append('página de faturamento não encontrada')
        return r
    t = frente[0]
    tj = ' '.join(txt(g) for _, g in linhas(t))
    m = re.search(r'\b(\d{44})\b', tj)
    r['chave'] = m[1] if m else None
    m = re.search(r'Classificação:\s*(.*?)\s+Tipo de', tj)
    r['classificacao'] = m[1] if m else None
    m = re.search(r'\b([AB])(\d\w?|S)\b', r['classificacao'] or '')
    if m:
        r['grupo'], r['subgrupo'] = m[1], m[1] + m[2]
    # UC: o número grande à direita do nome, acima da nota fiscal
    y_nf = next((w.y for w in t if w.t == 'NOTA' and w.x0 > 270 and w.y > 200), 300)
    r['ucs'] = [w.t for w in t if 290 < w.x0 < 390 and 225 < w.y < y_nf - 5 and re.fullmatch(RE_UC, w.t)]
    for _, g in linhas([w for w in t if w.x0 > 390 and 220 < w.y < 262]):
        m = re.fullmatch(r'(\d\d/\d\d/\d{4}) (\d\d/\d\d/\d{4}) (\d{1,3})', txt(g))
        if m:
            r['leitura_atual'], r['leitura_anterior'], r['dias'] = data(m[1]), data(m[2]), int(m[3])
    m = re.search(r'NOTA FISCAL Nº\s*(\d+)', tj)
    r['nf'] = m[1] if m else None
    m = re.search(r'DATA DE EMISSÃO:.{0,40}?(\d\d/\d\d/\d{4})', txt_col(t, 280, 480, y_nf - 3, y_nf + 14))
    r['emissao'] = data(m[1]) if m else None
    # referência, vencimento e total; o total pode vir coberto por asteriscos (débito automático, saldo zerado)
    for tt in reversed(frente):
        q = [w for w in tt if 38 < w.x0 < 265 and y_nf + 25 < w.y < y_nf + 85]
        ref = next((w for w in q if re.fullmatch(rf'(?:{M3})/\d{{4}}', w.t)), None)
        if not ref:
            continue
        lin = txt([w for w in q if abs(w.y - ref.y) < 4])
        r['mes'] = f'{ref.t[4:]}-{MESES[ref.t[:3]]:02d}'
        r['vencimento'] = r['vencimento'] or data(lin)
        m = re.search(r'R\$\s*(-?[\d.]+,\d\d-?)', lin)
        if m and r['total'] is None:
            r['total'] = num(m[1])
    r['total_mascarado'] = r['total'] is None
    for tt in frente:
        _itens(tt, r)
    _tributos(frente[-1], r)
    _medicoes(frente, r)
    if r['grupo'] == 'A':
        _historico_a(pags, r)
    else:
        _historico_b(frente[-1], r)
    return r


def txt_col(t, x0, x1, y0, y1):
    return ' '.join(txt(g) for _, g in linhas([w for w in t if x0 <= w.x0 < x1 and y0 <= w.y <= y1]))


def _itens(t, r):
    op = next((w for w in sorted(t, key=lambda w: w.y) if re.fullmatch(r'\d{12}', w.t) and w.x0 < 60 and w.y > 330), None)
    y0 = op.y + 2 if op else 368
    y1 = min([w.y for w in t if w.x0 < 70 and w.y > y0 + 40 and _linha_med(t, w)] or [646]) - 4
    for y, g in linhas([w for w in t if y0 < w.y < y1 and w.x0 < 450]):
        desc = txt([w for w in g if w.x0 < 148])
        unid = next((w.t for w in g if 146 < w.x0 < 172 and re.fullmatch(r'kWh|kW|kVArh|kVAr|kvar\w*|un', w.t, re.I)), None)
        if not desc and unid is None:
            c = colunas([w for w in g if e_num(w.t)], COL, 9)
            if c.get('valor'):
                r['subtotais'].append({'desc': 'TOTAL CONSOLIDADO' if r['grupo'] != 'A' else 'PARCIAL SEM RÓTULO', 'valor': num(c['valor'])})
                r['colunas'] = {k: num(v) for k, v in c.items() if not k.startswith('_')}
            continue
        nums = [w for w in g if w.x0 >= 160 and e_num(w.t)]
        if not nums:
            continue
        c = colunas(nums, COL, 9)
        # "Devolução" sozinha é a soma dos créditos do bloco "outros"; depois de "Total a Pagar" só há descontos
        # informativos e a repetição do total
        if re.match(r'(Sub)?total\b|Devolução$', desc, re.I):
            r['subtotais'].append({'desc': desc, 'valor': num(c.get('valor'))})
            if re.match(r'Total a Pagar', desc, re.I):
                break
            continue
        r['itens'].append(item(desc, unid, c))


def _linha_med(t, w):
    if not re.fullmatch(r'[A-Z]{0,4}\d{5,}', w.t):
        return False
    return any(abs(v.y - w.y) < 2 and v.t in ('Energia', 'Demanda') and 70 < v.x0 < 110 for v in t)


def _tributos(t, r):
    for w in t:
        if w.x0 > 448 and w.t in ('ICMS', 'PIS/PASEP', 'COFINS') and w.y > 330:
            v = [perto(t, w.y, a, b, 2) for a, b in ((483, 507), (507, 527), (530, 560))]
            if all(v):
                r['tributos'].setdefault(w.t[:3] if w.t[0] == 'P' else w.t, {
                    'base': num(v[0].t), 'aliq': num(v[1].t), 'valor': num(v[2].t)})


def _medicoes(frente, r):
    vistos = set()
    for t in frente:
        for w in t:
            if w.x0 > 70 or not _linha_med(t, w):
                continue
            g = [v for v in t if abs(v.y - w.y) < 2 and v.x0 < 270]
            gr = plano(txt([v for v in g if 70 < v.x0 < 128]))
            po = plano(txt([v for v in g if 128 <= v.x0 < 160]))
            c = colunas([v for v in g if v.x0 >= 158 and e_num(v.t)], MED, 10)
            k = (w.t, gr, po, tuple(c.get(a) for a in MED))
            if k in vistos:  # a página 2 repete o quadro
                continue
            vistos.add(k)
            if r['medidor'] is None:
                r['medidor'] = w.t
            r['medicoes'].append({'medidor': w.t, 'tipo': 'ativa' if 'ENERGIA ATIVA' in gr else 'demanda' if 'DEMANDA' in gr
                                  else 'injetada' if 'INJ' in gr or 'GERA' in gr else 'reativa', 'grandeza': gr,
                                  'posto': 'FP' if 'FORA' in po or po.startswith('F') else 'P' if 'PONTA' in po else 'I' if 'INTERM' in po else 'U',
                                  **{a: num(c.get(a)) for a in MED}, 'impresso': {a: c.get(a) for a in MED},
                                  'problema': [c[a] for a in ('_fora', '_conflito') if a in c] or None})
    for m in r['medicoes']:
        if m['tipo'] == 'ativa' and ('INJ' in m['grandeza'] or 'GERA' in m['grandeza']):
            m['tipo'] = 'injetada'
    for t in frente:
        for w in t:
            m = w.t == 'Demanda' and w.x0 > 450 and re.match(
                r'Demanda\s*(?:-\s*)?(.*?)\s*\[?kW\]?\s*([\d.,]+)$', txt([v for v in t if abs(v.y - w.y) < 2 and v.x0 > 450]))
            m = m or (w.t in ('Ponta', 'Fora', 'FPonta', 'Geração') and w.x0 > 450 and re.match(
                r'(.*?)\s*\[?kW\]?\s*([\d.,]+)$', txt([v for v in t if abs(v.y - w.y) < 2 and v.x0 > 450])))
            if m:
                po = plano(m[1])
                r['contratada'].setdefault('G' if 'GERA' in po else 'FP' if po.startswith('F') else 'P' if 'PONTA' in po
                                           else 'U', num(m[2]))


def _historico_b(t, r):
    ms = [w for w in t if 450 < w.x0 < 466 and w.t in MESES and w.y > 500]
    r['historico_meses_impressos'] = len(ms)
    for w in ms:
        a, v, d = (perto(t, w.y, x0, x1, 2.5) for x0, x1 in ((460, 471), (500, 530), (534, 548)))
        if a and v:
            r['historico'].append({'mes': f'20{int(a.t):02d}-{MESES[w.t]:02d}', 'kwh': num(v.t), 'dias': d and int(num(d.t))})


def _historico_a(pags, r):
    """Três quadros (ponta, fora ponta, demanda) ou quatro (demanda ponta e fora ponta), achados pelos títulos."""
    for t in pags:
        tit = {}
        for _, g in linhas([w for w in t if 200 < w.y < 240], 1.5):
            for i, w in enumerate(g[:-1]):
                if w.t in ('Consumo', 'Demanda'):
                    k = w.t[0] + {'Ponta': 'P', 'Fora': 'FP', 'Interm.': 'I', 'Intermediário': 'I'}.get(g[i + 1].t, 'U')
                    tit.setdefault(k, w.x0)
        if 'CP' not in tit or 'CFP' not in tit:
            continue
        f = 1000 if any('MWh' in w.t for w in t if 200 < w.y < 240) else 1

        def quadro(k):
            x = tit.get(k)
            out = {}
            for w in (t if x is not None else []):
                if x - 2 <= w.x0 < x + 14 and w.t in MESES and w.y > 220:
                    a, v, d = (perto(t, w.y, x + b, x + c, 2) for b, c in ((12, 25), (36, 80), (84, 102)))
                    if a and v:
                        out[f'20{int(a.t):02d}-{MESES[w.t]:02d}'] = (num(v.t), d and int(num(d.t)))
                    else:
                        r['avisos'].append(f'histórico: mês {w.t} sem valor')
            return out
        cp, cf, du, dp, df = (quadro(k) for k in ('CP', 'CFP', 'DU', 'DP', 'DFP'))
        r['historico_meses_impressos'] = len([w for w in t if tit['CP'] - 2 <= w.x0 < tit['CP'] + 14 and w.t in MESES and w.y > 220])
        for m in cp:
            if m in cf:
                r['historico'].append({'mes': m, 'ponta': round(cp[m][0] * f, 3), 'fponta': round(cf[m][0] * f, 3),
                                       'demanda': du.get(m, (None,))[0], 'demanda_p': dp.get(m, (None,))[0],
                                       'demanda_fp': df.get(m, (None,))[0], 'dias': cp[m][1]})
        m = re.search(r'Taxa de perda (\d+(?:,\d+)?)', ' '.join(txt(g) for _, g in linhas(t)))
        r['perda_pct'] = num(m[1]) if m else None
        return
