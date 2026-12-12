"""Gate de reconciliação SEFAZ para faturas de usina (Fase B).

avaliar_fatura(d) -> (veredito, motivo, detalhe)
  veredito: 'GRAVARIA' (passou — pode gravar automático) ou 'SEGURA' (retém p/ revisão humana).

Regra GRAVARIA (todas verdadeiras; senão SEGURA):
  1. a fatura tem chave de NF3e válida e a SEFAZ respondeu;
  2. a nota não está cancelada/substituída/denegada;
  3. consistência interna: soma dos itens do robô (com sinal) ≈ total lido (tol 0,5%);
  4. todos os itens do robô estão confirmados na NF3e (|valor| tol 0,01; item sem par é
     casado contra a SOMA de linhas NF3e de mesma descrição — trata linhas mescladas).
  A NF3e pode ter linhas fiscais EXTRA (duplicação ICMS) — toleradas.

Validado no modo sombra (12/12/2026): 24/24 faturas do Lote 1 = GRAVARIA. Ver [[fase_b_sombra_resultado]].
Reaproveita a lógica de C:\\usinas_thopen\\extrator\\sefaz_conferir.py.
"""
import os, re, sys

# Só precisamos do consultar_nf3e_sefaz (SEFAZ). Resolve o dir do engine pelo padrão candidato
# (igual ao detectar.py): funciona no Windows e na VPS. Não precisa de OPENAI key nem de .env.
_ENGINE_CANDS = (
    os.environ.get('SURE_ENGINE_DIR'),
    r'C:\Users\AlissonGonçalvesRodr\OneDrive - AMEnergia\Área de Trabalho\Docker\ressarcimento_system\worker\engine',
    '/opt/ressarcimento/ressarcimento_system/worker/engine',
    '/app/worker/engine',
)


def _bootstrap():
    for p in _ENGINE_CANDS:
        if p and os.path.isdir(p) and p not in sys.path:
            sys.path.insert(0, p)


_bootstrap()
from consultar_nf3e_sefaz import consultar_nf3e, chave_valida  # noqa: E402


def tofloat(x):
    if x is None or x == '':
        return None
    if isinstance(x, (int, float)):
        return float(x)
    s = str(x).strip().replace('R$', '').replace(' ', '')
    if ',' in s and '.' in s:
        s = s.replace('.', '').replace(',', '.')
    elif ',' in s:
        s = s.replace(',', '.')
    try:
        return float(s)
    except ValueError:
        return None


def _norm(s):
    return re.sub(r'\s+', ' ', (s or '').strip().lower())


def reconciliar(robo_itens, sefaz_itens, tol_val=0.01, tol_grp=0.02):
    """Pareia cada item do robô com um item da NF3e por |valor|; item sem par direto é
    casado contra a SOMA de linhas NF3e de mesma descrição. Devolve dict com robo_sem_par."""
    livres = [dict(x, _i=i) for i, x in enumerate(sefaz_itens)]
    pares, sem_par = [], []
    for it in robo_itens:
        v = tofloat(it.get('valor'))
        if v is None:
            continue
        k = next((j for j, x in enumerate(livres)
                  if x.get('valor_total_numerico') is not None
                  and abs(abs(v) - abs(x['valor_total_numerico'])) <= tol_val), None)
        if k is not None:
            pares.append({'descricao': it.get('descricao'), 'valor': v}); livres.pop(k)
            continue
        alvo = _norm(it.get('descricao'))
        grupo = [x for x in livres if _norm(x.get('descricao_abrev')) and (
                 _norm(x.get('descricao_abrev')) in alvo or alvo in _norm(x.get('descricao_abrev')))]
        soma = sum(abs(x.get('valor_total_numerico') or 0) for x in grupo)
        if grupo and abs(abs(v) - soma) <= max(tol_grp, soma * 0.01):
            ids = {x['_i'] for x in grupo}
            livres = [x for x in livres if x['_i'] not in ids]
            pares.append({'descricao': it.get('descricao'), 'valor': v, 'mesclado': len(grupo)})
        else:
            sem_par.append({'descricao': it.get('descricao'), 'valor': v})
    extra = [{'cci': x.get('codigo_cci'), 'desc': x.get('descricao_abrev'),
              'valor': x.get('valor_total_numerico')} for x in livres]
    return {'robo': len(robo_itens), 'sefaz': len(sefaz_itens), 'conferidos': len(pares),
            'robo_sem_par': sem_par, 'sefaz_extra': extra}


def avaliar_fatura(d):
    """Roda o gate completo sobre o JSON v2 do robô. Devolve (veredito, motivo, detalhe)."""
    det = {}
    chave = (((d.get('documento') or {}).get('nota_fiscal') or {}).get('chave_acesso') or '')
    chave = re.sub(r'\D', '', chave)
    det['chave'] = chave or None
    if not chave or not chave_valida(chave):
        return 'SEGURA', 'sem chave NF3e válida', det
    try:
        s = consultar_nf3e(chave)
    except Exception as e:  # noqa: BLE001
        return 'SEGURA', f'SEFAZ erro: {type(e).__name__}', det
    if not s or s.get('_erro'):
        return 'SEGURA', 'SEFAZ indisponível', det
    det['situacao_nota'] = s.get('situacao')
    det['sefaz_total'] = s.get('valor_total_numerico')
    situ = _norm(s.get('situacao'))
    if 'cancel' in situ or 'substitu' in situ or 'denegad' in situ:
        return 'SEGURA', f"nota {s.get('situacao')}", det

    itens = d.get('itens') or []
    total = tofloat((d.get('totais') or {}).get('total_a_pagar'))
    if itens and total is not None:
        soma = sum(tofloat(it.get('valor')) or 0 for it in itens)
        det['soma_itens_robo'] = round(soma, 2)
        det['total_robo'] = total
        if abs(soma - total) > max(0.02, abs(total) * 0.005):
            return 'SEGURA', f'soma itens {soma:.2f} ≠ total lido {total:.2f}', det

    sefaz_itens = s.get('itens') or []
    if not sefaz_itens:
        return 'SEGURA', 'NF3e sem itens p/ reconciliar', det
    recon = reconciliar(itens, sefaz_itens)
    det['reconciliacao'] = recon
    if recon['robo_sem_par']:
        ex = '; '.join(f"{p['descricao']}={p['valor']}" for p in recon['robo_sem_par'][:3])
        return 'SEGURA', f"{len(recon['robo_sem_par'])} item(ns) do robô não confirmados na NF3e: {ex}", det
    extra = len(recon['sefaz_extra'])
    return 'GRAVARIA', f"{recon['conferidos']}/{recon['robo']} itens confirmados na NF3e" + (
        f" (+{extra} fiscais)" if extra else ''), det
