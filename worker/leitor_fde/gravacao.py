"""O que o leitor próprio muda em uma linha da FATURA_DADOS_EXTRAIDOS. Sem banco e sem PDF: só compara valores."""
import json
import re

# mês e emissão ficam como o robô gravou: o mês da Enel SP segue outra convenção no banco e muda junto com as rejeições
NAO = {'mes_referencia', 'data_emissao_nf'}
ID = {'numero_medidor', 'numero_nf', 'chave_nfe'}
KWH = {'kwh_total', 'consumo_ativo_ponta_kwh', 'consumo_ativo_fponta_kwh', 'energia_compensada_kwh'}


def _f(v):
    try:
        return None if v in (None, '') else float(v)
    except (TypeError, ValueError):
        return None


def _id(v):
    return re.sub(r'\W', '', str(v or '')).lstrip('0')


def _lista(v):
    try:
        return json.loads(v) if isinstance(v, str) else v
    except ValueError:
        return None


def _hist(v):
    try:
        a = _lista(v)
        c = ('consumo_kwh', 'consumo_ponta_kwh', 'consumo_fponta_kwh', 'demanda_ponta_kw', 'demanda_fponta_kw')
        return sorted((int(e['ano']), str(e['mes'])[:3].upper(),
                       tuple(None if e.get(x) is None else round(float(e[x]), 1) for x in c)) for e in a) if a else None
    except (KeyError, TypeError, ValueError):
        return None


def _hist12(v):
    try:
        return {(int(q['ano']), int(q['mes'])): float(q['kwh']) for q in _lista(v)}
    except (KeyError, TypeError, ValueError):
        return None


def igual(col, lido, gravado):
    """O gravado já vale como o lido? Tolera só arredondamento e forma de escrever."""
    if gravado in (None, ''):
        return False
    if col in ID:
        return _id(lido) == _id(gravado)
    if col == 'historico_consumo_json':
        return _hist(lido) is not None and repr(_hist(lido)) == repr(_hist(gravado))
    if col == 'historico_consumo_12_meses':
        x, y = _hist12(lido), _hist12(gravado)
        return bool(x and y) and set(x) == set(y) and all(abs(x[k] - y[k]) <= 1.01 for k in x)
    if 'data' in col or 'grupo' in col:
        return str(lido)[:10] == str(gravado)[:10]
    x, y = _f(lido), _f(gravado)
    if x is None or y is None:
        return str(lido) == str(gravado)
    tol = max(1.0, abs(x) * 1e-4) if col in KWH else 1e-5 if col == 'constante_k' else 0.0011 if 'aliquota' in col else 0.011
    return abs(x - y) <= tol and not (y == 0 and x != 0)


def anteriores(atual, antiga):
    """ucs_anteriores com a unidade que está saindo, se ela era uma unidade (número ou código MTE/BTE da Enel SP)."""
    at, v = (atual or '').strip(), (antiga or '').strip()
    if not re.fullmatch(r'\d{8,12}|[MB]TE\d{7}', v) or not v.strip('0') or v in re.split(r'\s*,\s*', at):
        return atual
    return (at + ', ' if at else '') + v


def diferencas(gravado, lido, uni):
    """{coluna: valor novo}. `uni` = (unidade, situação) de trava.unidade."""
    d = {c: v for c, v in lido.items() if c not in NAO and not igual(c, v, gravado.get(c))}
    un, sit = uni
    if un and sit != 'mantida' and un != gravado.get('numero_instalacao'):
        d['numero_instalacao'] = un
        a = anteriores(gravado.get('ucs_anteriores'), gravado.get('numero_instalacao'))
        if a != gravado.get('ucs_anteriores'):
            d['ucs_anteriores'] = a
    return d
