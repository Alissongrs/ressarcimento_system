"""Estágio 1 do detector diário (Acesso Energia / Thopen) — SÓ LEITURA.

Compara o estado ATUAL do portal (um snapshot raspado da tela) contra o que já
conhecemos em dados_acesso.json e aponta o que é novo:
  - faturas/lançamentos novos em usinas já conhecidas (o caso comum, mensal);
  - usinas novas que apareceram no portal;
  - lançamentos reemitidos (mesmo mês, PDF/URL diferente).

NÃO baixa, NÃO extrai, NÃO grava no banco. Só gera um relatório datado.
Os estágios 2 (coleta+extração) e 3 (SEFAZ) consomem esse relatório depois.

Uso:
  python -I -X utf8 detectar.py alvo
      → escreve deteccao/alvo.json = window.__alvo p/ o scrape (as 97 usinas conhecidas).

  python -I -X utf8 detectar.py diff <snapshot.json>
      → snapshot no formato coleta (lista de {id,nome,...,linhas:[[mm/aaaa,cli,...,url]]}).
        Gera deteccao/relatorio_<AAAAMMDD_HHMMSS>.json e .txt e imprime o resumo.
        Código de saída 10 se houver novidade, 0 se nada novo (útil p/ agendador).
"""
import json
import os
import re
import sys
from datetime import datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
DADOS = os.path.join(AQUI, 'dados_acesso.json')
SAIDA = os.path.join(AQUI, 'deteccao')

# campos que o scrape de tela (coleta_tela.js / __alvo) espera por usina
CAMPOS_ALVO = ['id', 'nome', 'ug', 'cidade', 'uf', 'projeto', 'finalidade']


def carrega_dados():
    return json.load(open(DADOS, encoding='utf-8'))


def norm_url(u, pref):
    """Reduz a URL à parte estável (a key no S3), p/ comparar link antigo×novo."""
    if not u:
        return ''
    u = u.strip()
    if u.startswith(pref):
        u = u[len(pref):]
    # tira querystring (assinaturas S3 expiram e mudam) e barras iniciais
    u = u.split('?', 1)[0].lstrip('/')
    return u


def conhecidos(dados):
    """Monta os índices do que já conhecemos a partir do dados_acesso.json local."""
    pref = dados['prefixo_link']
    usinas = {int(u['id_usina']): u for u in dados['usinas']}
    # (id_usina, mes) -> url_norm  (o que já está catalogado)
    fat = {}
    for u in dados['usinas']:
        uid = int(u['id_usina'])
        for l in u['lancamentos']:
            mes = l[0]
            rel = l[8] if len(l) > 8 else ''
            fat[(uid, mes)] = norm_url(rel, pref)
    return pref, usinas, fat


def mes_db_para_snapshot(m):
    """FT_USINAS_ACESSO_LANCAMENTOS.mes_referencia é 'AAAA-MM'; o snapshot usa 'MM/AAAA'."""
    if m and re.match(r'^\d{4}-\d{2}$', m):
        a, mm = m.split('-')
        return f'{mm}/{a}'
    return m


def conhecidos_db():
    """Estado conhecido lido do banco do SURE (modo VPS). Só SELECT — não grava nada.
    usinas = DM_USINAS ; faturas = FT_USINAS_ACESSO_LANCAMENTOS (id_usina, mes_referencia, link_pdf)."""
    # credenciais ficam no pdf_pipeline do ressarcimento_system (fora deste projeto).
    # No VPS o job exporta SURE_IA_DIR (igual aos outros job_*.sh).
    cand = [os.environ.get('SURE_IA_DIR'),
            r'C:\Users\AlissonGonçalvesRodr\OneDrive - AMEnergia\Área de Trabalho\Docker\ressarcimento_system\ia\Copia\essencial',
            '/opt/ressarcimento/ressarcimento_system/ia/Copia/essencial',
            '/app/ia/Copia/essencial', '/app']
    for p in cand:
        if p and os.path.isdir(p):
            sys.path.insert(0, p)
    from pdf_pipeline import DB  # noqa: E402
    import mysql.connector  # noqa: E402
    pref = os.environ.get('ACESSO_PREFIXO_LINK',
                          'https://arquivos-faturas.s3.us-east-2.amazonaws.com/rzk-ml/fatura-upload/')
    c = mysql.connector.connect(**DB)
    cur = c.cursor()
    cur.execute('SELECT id_usina, nome, distribuidora, ug, uf FROM DM_USINAS')
    usinas = {int(r[0]): {'id_usina': int(r[0]), 'nome': r[1], 'distribuidora': r[2], 'ug': r[3], 'uf': r[4]}
              for r in cur.fetchall()}
    fat = {}
    cur.execute('SELECT id_usina, mes_referencia, link_pdf FROM FT_USINAS_ACESSO_LANCAMENTOS')
    for uid, mes, link in cur.fetchall():
        fat[(int(uid), mes_db_para_snapshot(mes))] = norm_url(link or '', pref)
    cur.close()
    c.close()
    return pref, usinas, fat


def gerar_alvo():
    dados = carrega_dados()
    alvo = []
    for u in dados['usinas']:
        alvo.append({
            'id': int(u['id_usina']),
            'nome': u['nome'],
            'ug': u.get('ug'),
            'cidade': u.get('cidade'),
            'uf': u.get('uf'),
            'projeto': u.get('projeto'),
            'finalidade': u.get('finalidade'),
        })
    os.makedirs(SAIDA, exist_ok=True)
    p = os.path.join(SAIDA, 'alvo.json')
    json.dump(alvo, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'alvo.json escrito com {len(alvo)} usinas conhecidas: {p}')
    print('Cole no console do Thopen (logado):  window.__alvo = ' + '<conteúdo de alvo.json>')


def linha_mes(l):
    """mm/aaaa da linha raspada (primeira célula/campo)."""
    if isinstance(l, dict):
        cel = l.get('cel') or []
        return (cel[0] if cel else '') or ''
    return l[0] if l else ''


def linha_url(l):
    if isinstance(l, dict):
        return l.get('url') or ''
    return l[8] if len(l) > 8 else ''


def diff(snapshot_path, fonte='json'):
    if fonte == 'db':
        pref, usinas, fat = conhecidos_db()
    else:
        pref, usinas, fat = conhecidos(carrega_dados())
    snap = json.load(open(snapshot_path, encoding='utf-8'))
    if isinstance(snap, dict) and 'usinas' in snap:
        snap = snap['usinas']

    usinas_novas = []
    faturas_novas = []
    faturas_reemitidas = []
    vistas_usina = set()

    for r in snap:
        try:
            uid = int(r['id'])
        except (KeyError, TypeError, ValueError):
            continue
        vistas_usina.add(uid)
        nova = uid not in usinas
        if nova:
            usinas_novas.append({'id': uid, 'nome': r.get('nome'),
                                 'distribuidora': r.get('distribuidora'), 'uf': r.get('uf'),
                                 'ug': r.get('ug'), 'n_lancamentos': len(r.get('linhas', []))})
        for l in r.get('linhas', []):
            mes = linha_mes(l)
            if not re.match(r'^\d{2}/\d{4}$', mes or ''):
                continue
            url = linha_url(l)
            un = norm_url(url, pref)
            chave = (uid, mes)
            if chave not in fat:
                faturas_novas.append({'id_usina': uid, 'nome': r.get('nome'),
                                      'distribuidora': r.get('distribuidora'), 'uf': r.get('uf'),
                                      'mes': mes, 'url': url, 'usina_nova': nova})
            elif un and fat[chave] and un != fat[chave]:
                faturas_reemitidas.append({'id_usina': uid, 'nome': r.get('nome'),
                                           'mes': mes, 'url_novo': url,
                                           'url_conhecido': fat[chave]})

    # usinas conhecidas que não apareceram no snapshot (só informativo)
    ausentes = [{'id': uid, 'nome': usinas[uid]['nome']}
                for uid in usinas if uid not in vistas_usina] if snap else []

    agora = datetime.now()
    rel = {
        'quando': agora.isoformat(timespec='seconds'),
        'snapshot': os.path.basename(snapshot_path),
        'usinas_no_snapshot': len(vistas_usina),
        'usinas_conhecidas': len(usinas),
        'usinas_novas': usinas_novas,
        'faturas_novas': faturas_novas,
        'faturas_reemitidas': faturas_reemitidas,
        'usinas_ausentes_no_snapshot': ausentes,
    }
    os.makedirs(SAIDA, exist_ok=True)
    stamp = agora.strftime('%Y%m%d_%H%M%S')
    pj = os.path.join(SAIDA, f'relatorio_{stamp}.json')
    json.dump(rel, open(pj, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    linhas = []
    linhas.append(f'Detecção Acesso/Thopen — {rel["quando"]}')
    linhas.append(f'Snapshot: {rel["snapshot"]} | usinas no snapshot: {rel["usinas_no_snapshot"]} '
                  f'| conhecidas: {rel["usinas_conhecidas"]}')
    linhas.append('')
    linhas.append(f'USINAS NOVAS: {len(usinas_novas)}')
    for u in usinas_novas:
        linhas.append(f'  + [{u["id"]}] {u["nome"]} ({u.get("distribuidora")}/{u.get("uf")}) '
                      f'— {u["n_lancamentos"]} lançamentos no portal')
    linhas.append('')
    linhas.append(f'FATURAS NOVAS: {len(faturas_novas)}')
    for f in sorted(faturas_novas, key=lambda x: (x['nome'] or '', x['mes'])):
        tag = ' [usina nova]' if f['usina_nova'] else ''
        linhas.append(f'  + [{f["id_usina"]}] {f["nome"]} — {f["mes"]}{tag}')
    linhas.append('')
    linhas.append(f'FATURAS REEMITIDAS (mesmo mês, PDF diferente): {len(faturas_reemitidas)}')
    for f in faturas_reemitidas:
        linhas.append(f'  ~ [{f["id_usina"]}] {f["nome"]} — {f["mes"]}')
    if ausentes:
        linhas.append('')
        linhas.append(f'(usinas conhecidas ausentes no snapshot: {len(ausentes)} — '
                      'verifique se o scrape cobriu todas)')
    texto = '\n'.join(linhas)
    pt = os.path.join(SAIDA, f'relatorio_{stamp}.txt')
    open(pt, 'w', encoding='utf-8').write(texto + '\n')

    print(texto)
    print('')
    print(f'relatório: {pj}')
    novidade = bool(usinas_novas or faturas_novas or faturas_reemitidas)
    return 10 if novidade else 0


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == 'alvo':
        gerar_alvo()
        return 0
    if len(sys.argv) >= 3 and sys.argv[1] == 'diff':
        fonte = 'db' if '--db' in sys.argv else 'json'
        return diff(sys.argv[2], fonte)
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main())
