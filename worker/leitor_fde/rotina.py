#!/usr/bin/env python3
"""Leitor próprio da CPFL Piratininga e da Enel São Paulo na rotina: roda logo depois do pdf_pipeline.

Pega as faturas que o robô acabou de gravar, baixa o PDF, lê com o leitor próprio e passa pela trava. Fatura aceita:
corrige na FATURA_DADOS_EXTRAIDOS só os campos que diferem do impresso. Fatura recusada: fica como o robô gravou, com o
motivo registrado. Sem OCR, sem modelo de linguagem, sem custo.

  python3 leitor_fde/rotina.py            grava
  python3 leitor_fde/rotina.py --simular  só mostra o que mudaria (não grava nem cria tabela)

FT_LEITOR_FDE (criada aqui, se não existir) guarda uma linha por leitura, com os valores de antes e de depois: é por ela
que se desfaz. A fatura só é lida de novo se o robô passar nela outra vez — correção feita à mão depois não é desfeita.
"""
import argparse
import collections
import datetime as dt
import json
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
for _p in (RAIZ, RAIZ / 'engine'):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from leitor_fde import enel_sp, piratininga, trava as tv  # noqa: E402
from leitor_fde.gravacao import NAO, diferencas  # noqa: E402

DDL = """CREATE TABLE IF NOT EXISTS FT_LEITOR_FDE (
    id          BIGINT       NOT NULL AUTO_INCREMENT,
    id_fatura   BIGINT       NOT NULL,
    uid         VARCHAR(200) NULL,
    layout      VARCHAR(60)  NULL,
    resultado   VARCHAR(12)  NOT NULL,
    motivos     TEXT         NULL,
    antes_json  LONGTEXT     NULL,
    depois_json LONGTEXT     NULL,
    robo_em     DATETIME     NOT NULL,
    lido_em     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY ix_fatura (id_fatura, robo_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""
# última vez que o robô gravou a linha (o --force não mexe em extraido_em, só nos textos)
ROBO = "GREATEST(f.extraido_em, COALESCE(f.plumber_gerado_em, f.extraido_em), COALESCE(f.ocr_gerado_em, f.extraido_em))"
DIST = """(f.distribuidora LIKE '%PIRATININGA%' OR f.distribuidora LIKE '%ELETROPAULO%' OR f.distribuidora IN ('', 'ENEL', 'ENEL SP')
 OR f.distribuidora IS NULL OR (f.distribuidora LIKE '%ENEL%' AND f.distribuidora LIKE '%PAULO%'))"""
# leitor conferido contra a imagem nas faturas de agosto/2026 em diante
DESDE = '2026-08-01'
COLUNAS = [
    'numero_instalacao', 'ucs_anteriores', 'data_vencimento', 'numero_nf', 'chave_nfe', 'data_leitura_anterior',
    'data_leitura_atual', 'numero_medidor', 'grupo_tarifario', 'subgrupo_tarifario', 'kwh_total', 'consumo_ativo_ponta_kwh',
    'consumo_ativo_fponta_kwh', 'energia_compensada_kwh', 'demanda_faturada_ponta_kw', 'demanda_faturada_fponta_kw',
    'demanda_contratada_ponta_kw', 'demanda_contratada_fponta_kw', 'leit_ant_ativa_ponta', 'leit_atu_ativa_ponta',
    'leit_ant_ativa_fponta', 'leit_atu_ativa_fponta', 'constante_k', 'valor_total_fatura', 'valor_cip_cosip', 'icms_aliquota',
    'icms_valor', 'icms_base_calculo', 'pis_aliquota', 'pis_valor', 'cofins_aliquota', 'cofins_valor',
    'historico_consumo_12_meses', 'historico_consumo_json']


def log(*a):
    print(dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S'), '[leitor_fde]', *a, flush=True)


def _abrir(url):
    u = urllib.parse.quote((url or '').strip(), safe=":/?&=%#+,;@~!$'()*[]")
    if not u.startswith(('http://', 'https://')):
        return b''
    with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=30) as r:
        return r.read()


def primeira_fatura(html):
    """Portal com "1º Fatura" e "2º Fatura": a 1ª é a conta da distribuidora (mesma escolha do pdf_pipeline)."""
    for u, rotulo in re.findall(r"data-src=['\"](https://storage\.googleapis\.com/[^'\"]+)['\"][^>]*>\s*([^<]*)", html):
        if re.match(r'1.{0,6}Fatura', rotulo, re.I):
            return u
    return None


def baixar(url):
    b = _abrir(url)
    if b'%PDF-' not in b[:1024]:
        u = primeira_fatura(b.decode('iso-8859-1'))
        b = _abrir(u) if u else b''
    return b if b'%PDF-' in b[:1024] else None


def ler(pdf, gravado):
    """(layout, motivos, colunas lidas, unidade) — motivos vazio = aceita."""
    import fitz
    with fitz.open(stream=pdf, filetype='pdf') as doc:
        texto = '\n'.join(p.get_text() for p in doc)
        mod = piratininga if piratininga.detecta(texto) else enel_sp if enel_sp.detecta(texto) else None
        if mod is None:
            return None, [('sem texto digital ou não é destas distribuidoras', '')], {}, (None, '')
        r = mod.ler(doc)
    if 'desenho não reconhecido' in r['avisos']:
        return r['layout'], [('desenho não reconhecido', '')], {}, (None, '')
    motivos, _ = tv.trava(r, texto, gravado)
    uni = tv.unidade(r, gravado.get('numero_instalacao'), texto)
    if uni[0] is None:
        motivos.append(('sem unidade legível', ''))
    return r['layout'], motivos, tv.mapear(r), uni


def uma(f):
    """(situação, layout, motivos, diferenças). 'baixar' = não veio o PDF: tenta de novo na próxima rodada."""
    try:
        pdf = baixar(f['link_fatura'])
    except Exception as e:  # rede, link quebrado
        return 'baixar', None, [('não baixou', str(e)[:80])], {}
    if not pdf:
        return 'baixar', None, [('o link não devolveu PDF', '')], {}
    try:
        layout, motivos, lido, uni = ler(pdf, f)
    except Exception as e:  # PDF corrompido ou desenho inesperado: não derruba a rodada
        return 'recusada', None, [('erro de leitura', f'{type(e).__name__}: {e}'[:120])], {}
    if motivos:
        return 'recusada', layout, motivos, {}
    fora = set(lido) - set(COLUNAS) - NAO
    if fora:
        return 'recusada', layout, [('coluna não prevista', ', '.join(sorted(fora)))], {}
    return 'aceita', layout, [], diferencas(f, lido, uni)


def candidatas(cur, dias, limite, tem_log):
    novo = "NOT EXISTS (SELECT 1 FROM FT_LEITOR_FDE l WHERE l.id_fatura = f.id AND l.robo_em >= " + ROBO + ")" if tem_log else "1=1"
    cur.execute(f"""SELECT f.id, f.uid, f.link_fatura, {ROBO} AS robo_em, {', '.join('f.' + c for c in COLUNAS)}
        FROM FATURA_DADOS_EXTRAIDOS f WHERE {ROBO} >= NOW() - INTERVAL %s DAY AND {DIST}
          AND f.mes_referencia >= %s AND f.mes_referencia LIKE '____-__-__' AND COALESCE(f.link_fatura,'') <> ''
          AND COALESCE(f.cod_empresa,0) <> 14 AND {novo} ORDER BY f.id LIMIT %s""", (dias, DESDE, limite))
    return cur.fetchall()


def texto(v):
    return None if v is None else str(v)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--simular', action='store_true')
    ap.add_argument('--dias', type=int, default=8, help='faturas em que o robô passou nos últimos N dias')
    ap.add_argument('--limite', type=int, default=600)
    ap.add_argument('--saida', help='com --simular: grava o resultado em JSON')
    a = ap.parse_args()
    import mysql.connector
    from db_env import conexao
    con = mysql.connector.connect(**conexao('DB_APP_URL', connection_timeout=20))
    cur = con.cursor(dictionary=True)
    if not a.simular:
        cur.execute(DDL)
    cur.execute("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'FT_LEITOR_FDE'")
    fats = candidatas(cur, a.dias, a.limite, cur.fetchone()['n'] > 0)
    con.commit()
    log(f'{len(fats)} fatura(s) para ler' + (' — simulação' if a.simular else ''))
    tot, campos, saida = collections.Counter(), collections.Counter(), {}
    with ThreadPoolExecutor(4) as ex:
        for f, (sit, layout, motivos, d) in zip(fats, ex.map(uma, fats)):
            if a.simular:
                saida[f['id']] = dict(situacao=sit, layout=layout, motivos=motivos, depois=d, antes={c: texto(f[c]) for c in d})
            else:
                sit = gravar(con, cur, f, sit, layout, motivos, d)
            tot['corrigida' if sit == 'aceita' and d else sit] += 1
            campos.update(list(d) if sit == 'aceita' else [])
            if motivos:
                log(f"{f['id']} {sit}: " + '; '.join(f'{m} {x}'.strip() for m, x in motivos)[:300])
    if a.saida:
        Path(a.saida).write_text(json.dumps(saida, ensure_ascii=False, default=str), encoding='utf-8')
    log('resultado:', dict(tot), '| campos:', dict(campos.most_common(12)))
    con.close()
    return 1 if tot['erro'] else 0


def gravar(con, cur, f, sit, layout, motivos, d):
    """Fatura e registro na mesma transação: não há correção sem o valor de antes guardado."""
    if sit == 'baixar':
        return sit
    try:
        if d:
            cur.execute(f"UPDATE FATURA_DADOS_EXTRAIDOS SET {', '.join(c + ' = %s' for c in d)} WHERE id = %s AND uid <=> %s",
                        [*d.values(), f['id'], f['uid']])
            if cur.rowcount != 1:
                raise RuntimeError(f'{cur.rowcount} linhas alteradas')
        cur.execute("""INSERT INTO FT_LEITOR_FDE (id_fatura, uid, layout, resultado, motivos, antes_json, depois_json, robo_em)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    (f['id'], f['uid'], layout, sit, json.dumps(motivos, ensure_ascii=False) if motivos else None,
                     json.dumps({c: texto(f[c]) for c in d}, ensure_ascii=False) if d else None,
                     json.dumps(d, ensure_ascii=False, default=str) if d else None, f['robo_em']))
        con.commit()
        return sit
    except Exception as e:
        con.rollback()
        log(f"{f['id']} NÃO gravada: {type(e).__name__}: {e}"[:300])
        return 'erro'


if __name__ == '__main__':
    sys.exit(main())
