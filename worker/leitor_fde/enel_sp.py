"""Leitor próprio da Enel São Paulo (Eletropaulo) para a FDE. Quatro desenhos, reconhecidos pela posição do título
"Itens de Fatura" e pela altura da página:
  B_NOVO  A4, grupo B (faturamento à esquerda, "CONSUMO / kWh" à direita)   — não era lido por nenhum leitor
  A_NOVO  612×1008, grupo A (medição à esquerda, faturamento à direita)
  B_SAP   A4, grupo B, modelo em preto e branco
  A_SAP   A4, grupo A, modelo em preto e branco
"""
import re

from .comum import MESES, colunas, data, e_num, item, linhas, num, palavras, perto, plano, txt, vazio

NOME = 'enel_sp_fde_v1'
CNPJ = '61695227000193'
K_IT = ('quant', 'preco', 'valor', 'piscofins', 'base', 'aliq', 'icms', 'tarifa')
K_MED = ('ant', 'atu', 'k', 'consumo')
# it: bordas direitas dos itens; un: faixa da unidade; med: idem da medição (gr, po, n = início de grandeza, posto e
# números); tr: tributos (x do nome e bordas); hi: histórico (x do mês e bordas)
DES = {
    'B_NOVO': dict(it=(186, 217, 240, 264, 287, 302, 326, 345), un=(148, 165), ix=(40, 348),
                   med=(184, 203, 223, 244), gr=90, po=122, n=160, mx=248, tr=(345, 372, 398, 422, 445), hi=(446, 468, 515, 527)),
    'A_NOVO': dict(it=(403, 435, 458, 482, 505, 524, 544, 565), un=(362, 379), ix=(284, 575),
                   med=(187, 216, 243, 280), gr=72, po=131, n=163, mx=283, tr=(41, 70, 113, 150, 191), hi=(43, 62, 118, 205, 262, 292)),
    'B_SAP': dict(it=(166, 191, 230, 250, 284, 300, 322, 343), un=(124, 139), ix=(48, 346),
                  med=(170, 191, 215, 246), gr=97, po=130, n=149, mx=250, tr=(345, 370, 397, 418, 442), hi=(443, 462, 498, 510)),
    'A_SAP': dict(it=(385, 412, 443, 472, 499, 512, 532, 550), un=(345, 359), ix=(275, 556),
                  med=(188, 218, 240, 273), gr=72, po=125, n=163, mx=275, tr=(39, 70, 111, 151, 183), hi=(39, 62, 127, 203, 255, 291)),
}


def detecta(t):
    p = plano(t)
    return 'ELETROPAULO METROPOLITANA' in p and 'DESCRICAO DO FATURAMENTO' in p or \
        ('ELETROPAULO' in p or 'ENEL DISTRIBUICAO SAO PAULO' in p) and 'NOTA FISCAL' in p


def desenho(t, alt):
    h = next((w for w in t if w.t == 'Itens' and w.y > 280), None)
    if h is None:
        return None, None
    if alt > 900:
        return ('A_NOVO', h) if h.x0 > 250 else (None, h)
    return ('A_SAP' if h.x0 > 250 else 'B_NOVO' if h.x0 > 70 else 'B_SAP'), h


def ler(doc):
    r = vazio(NOME)
    # a régua escondida "DEMFP…" da margem do modelo 612×1008 fica no topo, fora dos quadros
    t = [w for w in palavras(doc[0]) if not (w.y < 60 and w.x0 < 110)]
    des, h = desenho(t, doc[0].rect.height)
    if des is None:
        r['avisos'].append('desenho não reconhecido')
        return r
    D = DES[des]
    r['layout'] = f'{NOME}:{des}'
    r['_x'] = h.x0
    topo = [w for w in t if w.y < 195]
    tj = ' '.join(txt(g) for _, g in linhas(topo))
    r['classificacao'] = cl = txt([w for w in topo if 68 < w.y < 98 and w.x0 < 200])
    sg = {w.t for w in topo if 68 < w.y < 98 and w.x0 < 200 and re.fullmatch(r'A[1-4]a?|AS|B[1-4]', w.t)}
    if len(sg) == 1:
        r['subgrupo'] = sg.pop()
        r['grupo'] = r['subgrupo'][0]
    for _, g in linhas([w for w in topo if 70 < w.y < 100 and w.x0 > 310], 3):
        m = re.fullmatch(r'(\d\d/\d\d/\d{4}) (\d\d/\d\d/\d{4}) (\d{1,3}) (\d\d/\d\d/\d{4})', txt(g))
        if m:
            r['leitura_anterior'], r['leitura_atual'], r['dias'] = data(m[1]), data(m[2]), int(m[3])
    m = re.search(r'NOTA FISCAL Nº\s*(\d+)', tj)
    r['nf'] = m[1] if m else None
    m = re.search(r'EMISSÃO:\s*(\d\d/\d\d/\d{4})', tj)
    r['emissao'] = data(m[1]) if m else None
    dir_ = ' '.join(txt(g) for _, g in linhas([w for w in topo if w.x0 > 275]))
    m = re.search(r'acesso:?\s*((?:\d{4}\s*){11})', dir_)
    r['chave'] = re.sub(r'\s', '', m[1]) if m else None
    # quadro do meio (referência, vencimento e total)
    q = [w for w in topo if 198 < w.x0 < 274 and 100 < w.y < 190]
    m = re.search(r'(?<![\d/])(\d\d)/(\d{4})(?!\d)', ' '.join(w.t for w in q if re.fullmatch(r'\d\d/\d{4}', w.t)))
    r['mes'] = f'{m[2]}-{m[1]}' if m else None
    r['vencimento'] = next((data(w.t) for w in q if re.fullmatch(r'\d\d/\d\d/\d{4}', w.t)), None)
    m = re.search(r'R\$\s*(-?[\d.]+,\d\d-?)', txt([w for w in q if w.y > 155]))
    r['total'] = num(m[1]) if m else None
    r['total_mascarado'] = r['total'] is None
    # UC: "instalação / conta"; os dois números são impressos no mesmo campo
    m = re.search(r'\b(\w{6,12})\s*/\s*(\d{9,13})\b', txt([w for w in topo if 150 < w.y < 190 and w.x0 < 200]))
    r['ucs'] = [m[1], m[2]] if m else []
    _itens(t, h, D, r)
    _tributos(t, D, r)
    _medicoes(t, h, D, r, des)
    _historico(t, h, D, r, des)
    if des[0] == 'A':
        for _, g in linhas([w for w in t if w.y > h.y + 100 and 184 < w.x0 < 305]):
            m = re.match(r'DEMANDA(.*?)-\s*KW\s+([\d.,]+)(?= |$)', plano(txt(g)))
            if m:
                p = m[1]
                r['contratada'].setdefault('G' if 'GERA' in p else 'FP' if re.search(r'F(ORA|\.)? ?PONTA|FP', p) else
                                           'P' if 'PONTA' in p else 'U', num(m[2]))
    return r


def _itens(t, h, D, r):
    x0, x1 = D['ix']
    fim = next((w for w in sorted(t, key=lambda w: w.y) if w.t == 'TOTAL' and x0 <= w.x0 < x0 + 15 and w.y > h.y), None)
    if fim is None:
        r['avisos'].append('linha TOTAL não encontrada')
    ye = fim.y + 1.5 if fim else h.y + 130
    un0, un1 = D['un']
    anc = dict(zip(K_IT, D['it']))
    for y, g in linhas([w for w in t if h.y + 6.5 < w.y < ye and x0 <= w.x0 < x1], 2):
        unid = next((w for w in g if un0 <= w.x0 < un1 and re.fullmatch(r'KWH|KW|KVARH|KVAR|DIAS|UN', w.t, re.I)), None)
        nums = [w for w in g if w.x0 >= un1 - 4 and (e_num(w.t) or re.fullmatch(r'\d+(,\d+)?%', w.t))]
        desc = txt([w for w in g if w is not unid and w not in nums])
        if not desc:
            if nums:
                r['avisos'].append('linha de números sem descrição: ' + txt(nums))
            continue
        c = colunas(nums, anc, 8)
        if re.match(r'Subtotal|TOTAL$', desc):
            r['subtotais'].append({'desc': desc, 'valor': num(c.get('valor'))})
            if desc == 'TOTAL':
                r['colunas'] = {k: num(v) for k, v in c.items() if not k.startswith('_')}
            continue
        if not nums:
            if r['itens']:
                r['itens'][-1]['desc'] += ' ' + desc
            continue
        it = item(desc, unid.t if unid else None, c)
        it['piscofins'] = num(c.get('piscofins'))
        r['itens'].append(it)


def _tributos(t, D, r):
    n0, n1, b, a, v = D['tr']
    for w in t:
        if n0 <= w.x0 < n0 + 10 and w.t in ('PIS/PASEP', 'COFINS', 'ICMS') and w.y > 300:
            x = [min((p for p in t if abs(p.x1 - e) < 6 and abs(p.y - w.y) <= 3 and e_num(p.t)),
                     key=lambda p: abs(p.y - w.y), default=None) for e in (b, a, v)]
            if all(x):
                r['tributos'].setdefault(w.t[:3] if w.t[0] == 'P' else w.t,
                                         {'base': num(x[0].t), 'aliq': num(x[1].t), 'valor': num(x[2].t)})


def _medicoes(t, h, D, r, des):
    c0 = next((w for w in t if w.t == 'Medidor' and w.x0 < 75 and w.y > 290), None)
    if c0 is None:
        return
    lim = min([w.y for w in t if w.y > c0.y + 8 and w.x0 < 110 and w.t in ('PREFEITURA', 'TRIBUTOS', 'PIS/PASEP', 'RESPONSÁVEL')]
              or [c0.y + 170])
    anc = dict(zip(K_MED, D['med']))
    for y, g in linhas([w for w in t if c0.y + 4 < w.y < lim - 2 and w.x0 < D['mx']], 2):
        s = plano(txt(g))
        m = re.search(r'PERDA DE TRANSF\S*\s*-?\s*(\d+(?:,\d+)?)', s)
        if m:
            r['perda_pct'] = num(m[1])
            continue
        if not re.fullmatch(r'\w*\d{4,}\w*', g[0].t) or g[0].x0 > 60:
            continue
        ns = [w for w in g if w.x0 >= D['n'] and e_num(w.t)]
        if not ns:
            continue
        gr = plano(txt([w for w in g if D['gr'] <= w.x0 < D['po']]))
        po = plano(txt([w for w in g if D['po'] <= w.x0 < D['n'] and w not in ns]))
        c = colunas(ns, anc, 9)
        r['medidor'] = r['medidor'] or g[0].t
        tipo = 'injetada' if 'INJ' in gr or 'GER' in gr else 'ativa' if 'ATV' in gr else 'demanda' if gr.startswith('DEMANDA') \
            else 'reativa'
        r['medicoes'].append({'medidor': g[0].t, 'tipo': tipo, 'grandeza': gr,
                              'posto': 'FP' if po.startswith('F') else 'P' if po == 'PONTA' else 'I' if po.startswith('INT') else 'U',
                              'posto_impresso': po, **{a: num(c.get(a)) for a in K_MED},
                              'impresso': {a: c.get(a) for a in K_MED},
                              'problema': [c[a] for a in ('_fora', '_conflito') if a in c] or None})


def _historico(t, h, D, r, des):
    x0, x1, *b = D['hi']
    ms = [w for w in sorted(t, key=lambda w: w.y) if x0 <= w.x0 < x1 and w.y > h.y and
          re.fullmatch(r'[A-Za-z]{3}/\d\d', w.t) and w.t[:3].upper() in MESES]
    r['historico_meses_impressos'] = len(ms)

    def em(w, e, tol=6):
        return min((p for p in t if abs(p.x1 - e) < tol and abs(p.y - w.y) <= 3 and e_num(p.t)),
                   key=lambda p: abs(p.y - w.y), default=None)
    for w in ms:
        mes = f'20{w.t[4:]}-{MESES[w.t[:3].upper()]:02d}'
        v = [em(w, e) for e in b]
        if des[0] == 'B':
            if v[0]:
                r['historico'].append({'mes': mes, 'kwh': num(v[0].t), 'dias': v[1] and int(num(v[1].t))})
        elif v[1] and v[2]:
            r['historico'].append({'mes': mes, 'demanda': v[0] and num(v[0].t), 'ponta': num(v[1].t),
                                   'fponta': num(v[2].t), 'dias': v[3] and int(num(v[3].t))})
