"""Saída para as colunas da FATURA_DADOS_EXTRAIDOS e trava de gravação.

`mapear(r)`  → {coluna: valor}, só com o que está impresso (ou soma de parcelas impressas do mesmo item, ex.: consumo
               faturado em duas linhas). Coluna sem valor impresso não entra no dicionário.
`trava(r, texto, gravado)` → (motivos, avisos). Qualquer motivo recusa a fatura INTEIRA; aviso não recusa.
`unidade(r, gravada, texto)` → (unidade a gravar, situação).
"""
import json
import re

from .comum import MESES, plano

INV = {v: k for k, v in MESES.items()}


# ── itens ────────────────────────────────────────────────────────────────────
def classe(it):
    """(tipo, posto) do item. Tipos: consumo_tusd, consumo_te, comp_tusd, demanda, ultrapassagem, demanda_geracao,
    reativo, cip, bandeira, outro."""
    d = plano(it['desc'])
    un = plano(it['unid'] or '')
    po = 'FP' if re.search(r'\bF(ORA)?\.?( DE)? ?PONTA\b|\bFPT?A?\b', d) else 'P' if re.search(r'\bPONTA\b|\bPTA?\b', d) else \
        'I' if 'INTERM' in d else 'U'
    if re.match(r'(COSIP|CIP)\b|CONTRIBUICAO CUSTEIO IP', d):
        return 'cip', None
    if 'BAND' in d:
        return 'bandeira', po
    if re.search(r'REAT|UFER|UFDR|DMCR', d):
        return 'reativo', po
    if un == 'KW':
        if re.search(r'ULTRAP|\bULTR?\b', d):
            return 'ultrapassagem', po
        if 'GER' in d:
            return 'demanda_geracao', None
        if 'LEI ESTADUAL' in d:
            return 'demanda', 'LEI'
        return ('demanda', po) if re.match(r'DEMANDA|USO SIST', d) else ('outro', None)
    if un != 'KWH':
        return 'outro', None
    if re.search(r'ART\.? ?323|REN ?1000', d):
        return 'outro', None
    te = bool(re.search(r'\bTE\b|\(TE\)|\bTE-', d))
    if re.search(r'\bINJ|EN COMP|COMPENSADA', d):
        return ('comp_te' if te else 'comp_tusd'), po
    if re.match(r'CONSUMO|USO SIST|TUSD ENC CONS|CUSTO D|DISP SISTEMA|EN FORNECIDA|EN CONSUMIDA|ENERGIA \(TE\)|CONS (PONTA|FPONTA|INTERM)', d):
        return ('consumo_te' if te else 'consumo_tusd'), po
    return 'outro', None


def _soma(r, tipo, posto=None):
    v = [i['quant'] for i in r['itens'] if classe(i)[0] == tipo and (posto is None or classe(i)[1] == posto)]
    return round(sum(v), 4) if v and None not in v else None


def consumo(r):
    """{posto: kWh faturado}. Usa a TUSD (existe também no mercado livre)."""
    return {p: s for p in ('U', 'P', 'I', 'FP') if (s := _soma(r, 'consumo_tusd', p)) is not None}


def demanda(r):
    d = {p: s for p in ('U', 'P', 'FP') if (s := _soma(r, 'demanda', p)) is not None}
    lei = [i['quant'] for i in r['itens'] if classe(i) == ('demanda', 'LEI')]
    k = r['contratada']
    if lei and not d and 'P' in k:  # azul só com parcelas da lei estadual: o posto é o da contratada de mesmo valor
        for q in lei:
            po = [p for p in ('P', 'FP') if k.get(p) == q]
            if len(po) != 1 or po[0] in d:
                return {}
            d[po[0]] = q
    elif lei and set(d) <= {'U'}:  # verde: a parcela da lei estadual completa a demanda faturada
        d['U'] = round(d.get('U', 0) + sum(lei), 4)
    elif lei:  # azul: o posto da parcela é o do item de demanda com a mesma tarifa sem tributos
        tar = {i['tarifa']: classe(i)[1] for i in r['itens'] if classe(i)[0] == 'demanda' and classe(i)[1] != 'LEI'}
        for i in r['itens']:
            if classe(i) == ('demanda', 'LEI'):
                if len(tar) < 2 or i['tarifa'] not in tar:
                    return {}
                d[tar[i['tarifa']]] = round(d[tar[i['tarifa']]] + i['quant'], 4)
    return d


def mapear(r):
    s = {}

    def p(c, v):
        if v is not None and v != '':
            s[c] = v
    for a, b in (('mes', 'mes_referencia'), ('vencimento', 'data_vencimento'), ('emissao', 'data_emissao_nf'), ('nf', 'numero_nf'),
                 ('chave', 'chave_nfe'), ('leitura_anterior', 'data_leitura_anterior'), ('leitura_atual', 'data_leitura_atual'),
                 ('medidor', 'numero_medidor'), ('grupo', 'grupo_tarifario'), ('subgrupo', 'subgrupo_tarifario')):
        p(b, r[a] + '-01' if a == 'mes' and r[a] else r[a])
    c = consumo(r)
    if c:
        p('kwh_total', round(sum(c.values()), 4))
        if set(c) == {'U'}:
            p('consumo_ativo_fponta_kwh', c['U'])  # convenção da FDE: posto único fica em fora ponta
        else:
            p('consumo_ativo_ponta_kwh', c.get('P'))
            p('consumo_ativo_fponta_kwh', c.get('FP'))
    p('energia_compensada_kwh', _soma(r, 'comp_tusd'))
    d = demanda(r)
    p('demanda_faturada_ponta_kw', d.get('P'))
    p('demanda_faturada_fponta_kw', d.get('FP', d.get('U')))
    k = r['contratada']
    if r['grupo'] == 'A':
        p('demanda_contratada_ponta_kw', k.get('P'))  # verde: uma só demanda, fica em fora ponta
        p('demanda_contratada_fponta_kw', k.get('FP', k.get('U')))
    at = [m for m in r['medicoes'] if m['tipo'] == 'ativa']
    for posto, col in (('P', 'ponta'), ('FP', 'fponta'), ('U', 'fponta')):
        l = [m for m in at if m['posto'] == posto]
        if len(l) > 1:  # linha repetida sem avanço (mudança de bandeira ou tarifa no ciclo) não é outro registrador
            l = [m for m in l if m['ant'] != m['atu'] or m['ant'] is None] or l
        # dois registradores no mesmo posto (capacitivo e indutivo, ou troca de medidor) não cabem numa coluna só
        if len(l) == 1 and (posto != 'U' or len(at) == 1):
            p(f'leit_ant_ativa_{col}', l[0]['ant'])
            p(f'leit_atu_ativa_{col}', l[0]['atu'])
    ks = {m['k'] for m in at if m['k']}
    if len(ks) == 1:
        p('constante_k', ks.pop())
    p('valor_total_fatura', total(r)[0])
    cip = [i['valor'] for i in r['itens'] if classe(i)[0] == 'cip']
    if cip and None not in cip:
        p('valor_cip_cosip', round(sum(cip), 2))
    for t, pre in (('ICMS', 'icms'), ('PIS', 'pis'), ('COFINS', 'cofins')):
        x = r['tributos'].get(t)
        if x:
            p(f'{pre}_aliquota', x['aliq'])
            p(f'{pre}_valor', x['valor'])
            if t == 'ICMS':
                p('icms_base_calculo', x['base'])
    if r['historico']:
        h = sorted(r['historico'], key=lambda x: x['mes'])
        p('historico_consumo_12_meses', json.dumps([{'ano': int(x['mes'][:4]), 'mes': int(x['mes'][5:]),
                                                     'kwh': round(x['kwh'] if 'kwh' in x else x['ponta'] + x['fponta'], 3)} for x in h]))
        p('historico_consumo_json', json.dumps([{
            'ano': int(x['mes'][:4]), 'mes': INV[int(x['mes'][5:])], 'consumo_kwh': x.get('kwh'),
            'consumo_ponta_kwh': x.get('ponta'), 'consumo_fponta_kwh': x.get('fponta'), 'demanda_ponta_kw': x.get('demanda_p'),
            'demanda_fponta_kw': x.get('demanda_fp') if x.get('demanda_fp') is not None else x.get('demanda'),
            'dias_ciclo': x.get('dias')} for x in reversed(h)]))
    return s


def total(r):
    """(valor, origem). Total a pagar impresso; coberto por asteriscos ou 0,00 → total impresso no quadro de itens
    (decisão do usuário de 29/11/2026)."""
    if r['total']:
        return r['total'], 'total a pagar'
    sub = {plano(s['desc']): s['valor'] for s in r['subtotais']}
    for k in ('TOTAL CONSOLIDADO', 'TOTAL', 'TOTAL DISTRIBUIDORA', 'SUBTOTAL'):
        if sub.get(k):
            return sub[k], k.lower()
    return r['total'], 'zerado'


# ── unidade ──────────────────────────────────────────────────────────────────
def digitos(s):
    return re.sub(r'\D', '', s or '').lstrip('0')


def forma_unidade(u):
    """Motivo pelo qual o texto não serve de unidade, ou None."""
    s = re.split(r'\s+-\s+', (u or '').strip())[0]  # sufixo " - PG2" / " - AJA" vem da origem
    if not s:
        return 'vazia'
    if '/' in s:
        return 'com barra'
    if not digitos(s):
        return 'zerada'
    if re.fullmatch(r'\d\d[.\-/]?\d{4}', s):
        return 'parece período'
    if re.search(r'[A-Za-z]', s):
        return 'com letras'
    if not 6 <= len(digitos(s)) <= 12:
        return 'tamanho fora do padrão'
    return None


def unidade(r, gravada, texto):
    """A gravada só é trocada quando não está impressa na fatura, ou está fora do padrão (letras, barra, zeros).
    Enel SP imprime dois números no campo UC ("instalação / conta"): vale o segundo, que é o usado na maioria das
    linhas já gravadas e o único sempre numérico."""
    nova = next((digitos(u) for u in reversed(r['ucs']) if not forma_unidade(digitos(u))), None)
    g = re.split(r'\s+-\s+', (gravada or '').strip())[0]
    ruim = forma_unidade(gravada)
    impressa = bool(digitos(g)) and digitos(g) in {digitos(u) for u in r['ucs']}
    if impressa and not ruim:
        return gravada, 'mantida'
    if nova is None:
        return None, 'sem unidade legível'
    if ruim:
        return nova, f'trocada: gravada {ruim}'
    antigos = {digitos(x) for x in re.findall(r'[\d.\-]{6,20}', texto)}
    return nova, 'trocada: gravada só aparece fora do campo UC' if digitos(g) in antigos else 'trocada: gravada não impressa'


# ── trava ────────────────────────────────────────────────────────────────────
def _numeros(texto):
    out = set()
    for t in re.findall(r'-?\d[\d.]*(?:,\d+)?-?', texto):
        out.add(t.strip('-').rstrip('.'))
    return out


def trava(r, texto, gravado=None):
    mot, av = [], list(r['avisos'])

    def m(cod, det=''):
        mot.append((cod, det))
    # 1. essenciais e leitura da página
    falta = [n for n in ('grupo', 'mes', 'nf', 'chave', 'leitura_atual') if not r[n]] + ([] if r['ucs'] else ['unidade'])
    tot, orig = total(r)
    if tot is None:
        falta.append('total')
    if falta:
        m('campo essencial não lido', ', '.join(falta))
    if r['grupo'] == 'A' and not set(r['contratada']) & ({'U', 'P', 'FP'} if r['layout'].startswith('enel') else {'U', 'P', 'FP', 'G'}):
        # CPFL: unidade geradora pode ter só a demanda de geração contratada
        m('demanda contratada não lida')
    if len(r['ucs']) > 2:
        m('unidade ambígua', str(r['ucs']))
    if r['ucs'] and all(forma_unidade(digitos(u)) for u in r['ucs']):
        m('unidade fora do padrão', str(r['ucs']))
    ruins = [i['desc'] for i in r['itens'] if i['problema']] + [x['grandeza'] for x in r['medicoes'] if x['problema']]
    if ruins:
        m('coluna ambígua', '; '.join(ruins)[:120])
    # o PDF precisa ser o da linha: nota fiscal gravada diferente da impressa = arquivo de outra fatura
    nf = digitos((gravado or {}).get('numero_nf'))
    if nf and r['nf'] and nf != digitos(r['nf']):
        m('nota fiscal gravada é de outra fatura', f"{nf} × {r['nf']}")
    # 2. chave de acesso: dígito verificador, número da nota e mês de emissão
    if r['chave']:
        ch = r['chave']
        pesos = [2 + i % 8 for i in range(43)]
        dv = 11 - sum(int(a) * b for a, b in zip(reversed(ch[:43]), pesos)) % 11
        if (0 if dv > 9 else dv) != int(ch[43]):
            m('chave de acesso inválida', ch)
        elif r['nf'] and int(ch[25:34]) != int(r['nf']):
            m('nota fiscal não confere com a chave', f"{r['nf']} × {ch[25:34]}")
    # 3. todo número lido precisa estar impresso (o texto é relido por outro caminho, sem posições)
    imp = _numeros(texto)
    fora = [v for i in r['itens'] for v in i['impresso'].values() if v and v.strip('-').rstrip('%') not in imp]
    fora += [v for x in r['medicoes'] for v in x['impresso'].values() if v and v.strip('-') not in imp]
    if fora:
        m('número não impresso', ', '.join(fora[:6]))
    # 4. itens
    if not r['itens']:
        m('nenhum item lido')
    soma = round(sum(i['valor'] or 0 for i in r['itens']), 2)
    alvo = [s['valor'] for s in r['subtotais'] if plano(s['desc']) in ('TOTAL', 'TOTAL A PAGAR', 'TOTAL CONSOLIDADO')]
    alvo = [a for a in alvo if a is not None] or ([r['total']] if r['total'] is not None else [])
    if r['total'] is not None and r['total'] not in alvo:
        alvo.append(r['total'])
    if r['itens'] and not alvo:
        m('total não impresso')
    elif r['itens'] and any(abs(soma - a) > 0.05 for a in alvo):
        m('soma dos itens não fecha com o total', f'{soma} × {alvo}')
    for i in r['itens']:
        q, p, v = i['quant'], i['preco'], i['valor']
        if v is None:
            m('item sem valor', i['desc'])
        elif q and p and abs(q * p - abs(v)) > max(0.05, abs(v) * 0.001, q * 0.000006):
            m('quantidade × preço não fecha', f"{i['desc']}: {q} × {p} ≠ {v}")
    # 5. tributos: soma dos itens = quadro de tributos
    icms = round(sum(abs(i['icms'] or 0) * (-1 if (i['valor'] or 0) < 0 else 1) for i in r['itens']), 2)
    t = r['tributos'].get('ICMS')
    if t and abs(t['base'] * t['aliq'] / 100 - t['valor']) > max(0.03, t['base'] * 0.00006):
        m('ICMS: base × alíquota não fecha', str(t))
    if t and abs(icms - t['valor']) > 0.06:
        av.append(f"ICMS dos itens {icms} ≠ quadro {t['valor']}")
    # 6. medição: leitura × constante
    for x in r['medicoes']:
        if x['tipo'] not in ('ativa', 'reativa', 'injetada') or None in (x['ant'], x['atu'], x['k'], x['consumo']):
            continue
        dif = x['atu'] - x['ant']
        if dif < 0:
            dif += 10 ** len(str(int(x['ant'])))  # virada do registrador
        if abs(dif * x['k'] - x['consumo']) > max(1.01, x['k'] * 1.01, abs(x['consumo']) * 0.0005):
            if x['tipo'] == 'ativa':
                m('leitura × constante não fecha', f"({x['atu']:.0f}−{x['ant']:.0f})×{x['k']} ≠ {x['consumo']}")
            else:
                av.append(f"{x['grandeza']}: leitura × constante não fecha")
    if not r['medicoes']:
        av.append('quadro de medição vazio')
    # 7. consumo faturado: precisa de uma segunda prova impressa (medição com a perda, histórico do mês ou TE)
    c = consumo(r)
    med = [x['consumo'] for x in r['medicoes'] if x['tipo'] == 'ativa']
    if not c and r['grupo'] == 'A' and _soma(r, 'demanda') is not None and not any(classe(i)[0].startswith('consumo') for i in r['itens']) \
            and not any(med):
        av.append('fatura só de demanda, sem consumo faturado')
    elif not c:
        m('consumo faturado não lido')
    else:
        tot_c = sum(c.values())
        provas = []
        if med and None not in med:
            f = 1 + (r['perda_pct'] or 0) / 100
            kk = max([x['k'] or 1 for x in r['medicoes'] if x['tipo'] == 'ativa'])
            if any(abs(sum(med) * g - tot_c) <= max(1.5, 2.1 * kk * f, tot_c * 0.0005) for g in {1, f}):
                provas.append('medição')
        h = next((x for x in r['historico'] if x['mes'] == r['mes']), None)
        if h:
            ok = abs(h['kwh'] - tot_c) <= 1 if 'kwh' in h else (abs(h['ponta'] - c.get('P', -9)) <= 1.01 and
                                                              abs(h['fponta'] - c.get('FP', -9)) <= 1.01)
            if ok:
                provas.append('histórico')
            else:
                av.append(f'histórico do mês {h} ≠ faturado {c}')
        te = _soma(r, 'consumo_te')
        acl = [i['quant'] for i in r['itens'] if re.match(r'ENERGIA ACL', plano(i['desc']))]
        if te is None and acl and None not in acl:
            te = round(sum(acl), 4)
        if te is not None and abs(te - tot_c) > 0.01:
            m('consumo da TUSD ≠ consumo da TE', f'{tot_c} × {te}')
        elif te is not None:
            provas.append('TE')
        if not provas:
            m('consumo sem segunda prova', f'faturado {c}, medido {med}')
        elif 'medição' not in provas:
            av.append(f'faturado {round(tot_c, 3)} ≠ medido {med} (mínimo, média ou ajuste)')
    # 8. histórico: completo em relação ao que a fatura imprime, meses seguidos, sem salto de escala
    hs = [x['mes'] for x in r['historico']]
    if len(hs) != r['historico_meses_impressos']:
        m('histórico incompleto', f"{len(hs)} de {r['historico_meses_impressos']} meses impressos")
    if len(set(hs)) != len(hs) or hs != sorted(hs, reverse=True):
        m('histórico incoerente', 'meses repetidos ou fora de ordem')
    elif hs and hs[0] != r['mes']:
        av.append(f"histórico começa em {hs[0]}, fatura de {r['mes']}")
    if not hs:
        av.append('fatura sem histórico impresso')
    return mot, av
