"""Carga das faturas de usinas baixadas da plataforma Acesso Energia (10/12/2026, aprovado pelo usuário).

Uso:  python -I -X utf8 carregar_acesso.py            → só simula (não abre transação de escrita)
      python -I -X utf8 carregar_acesso.py --aplicar  → grava no banco do SURE

O que faz (tudo aditivo):
  1. cria DM_USINAS e FT_USINAS_ACESSO_LANCAMENTOS (se não existem) e acrescenta id_usina, origem, link_pdf na FATURA_USINA;
  2. grava/atualiza o cadastro das usinas (DM_USINAS, id_usina = id da plataforma);
  3. para cada lançamento: PDF já na base (mesmo sha256) → só preenche id_usina/link_pdf onde estão vazios;
     PDF novo → robô (C:/usinas_thopen/extrator) + conferência; aceito → grava FATURA_USINA* (metodo robo, origem acesso);
     PDF com senha ou rejeitado → fica só o lançamento, sem fatura;
  4. faturas antigas da Thopen na mesma pasta de usina (ex.: demonstrativos FIT) recebem id_usina onde está vazio;
  5. grava os lançamentos da plataforma.
Gera backups/acesso_carga_<data>.json (o que foi tocado) e desfazer_<data>.sql.
"""
import glob, hashlib, json, os, re, sys
from datetime import datetime

AQUI = os.path.dirname(os.path.abspath(__file__))
# extrator e tools são irmãos do dir pai (acesso/ fica em tools/) nas duas árvores
# (C:\usinas_thopen\ e worker/usinas/) — resolve relativo, com override por env.
_TOOLS = os.environ.get('USINAS_TOOLS', os.path.join(AQUI, os.pardir))
_EXTRATOR = os.environ.get('USINAS_EXTRATOR', os.path.join(AQUI, os.pardir, os.pardir, 'extrator'))
sys.path.insert(0, _EXTRATOR)
sys.path.insert(0, _TOOLS)
import base  # noqa: E402
from rodar import TODOS, light  # noqa: E402
from validar import conferir  # noqa: E402
import carregar  # noqa: E402  (montar + DB)
import mysql.connector  # noqa: E402

# Fase B: gate de reconciliação SEFAZ antes de gravar a fatura (GATE_SEFAZ=1).
# Desligado por padrão → comportamento idêntico ao do Lote 1.
GATE_SEFAZ = os.environ.get('GATE_SEFAZ') == '1'
# SO_FATURAS=1: grava só fatura nova + lançamento; não mexe no DM_USINAS nem liga faturas antigas por pasta
SO_FATURAS = os.environ.get('SO_FATURAS') == '1'
if GATE_SEFAZ:
    sys.path.insert(0, AQUI)
    from gate_sefaz import avaliar_fatura  # noqa: E402

PASTAS = os.environ.get('FATURAS_USINAS_DIR',
                        r'C:\Users\AlissonGonçalvesRodr\OneDrive - AMEnergia\Área de Trabalho\Docker\faturas_usinas_acesso')
FILHAS = ['FATURA_USINA_ITENS', 'FATURA_USINA_MEDICOES', 'FATURA_USINA_DEMANDA', 'FATURA_USINA_GD', 'FATURA_USINA_HISTORICO']

DDL = [
    """CREATE TABLE IF NOT EXISTS DM_USINAS (
  id_usina              INT           NOT NULL COMMENT 'id da usina na plataforma Acesso Energia',
  nome                  VARCHAR(200)  NOT NULL,
  projeto               VARCHAR(200)  NULL,
  distribuidora         VARCHAR(120)  NULL,
  ug                    VARCHAR(40)   NULL COMMENT 'unidade geradora como na plataforma',
  instalacao            VARCHAR(40)   NULL COMMENT 'nº da instalação lido na fatura',
  finalidade            VARCHAR(120)  NULL,
  situacao              VARCHAR(60)   NULL,
  fonte                 VARCHAR(40)   NULL,
  titular               VARCHAR(250)  NULL,
  cidade                VARCHAR(120)  NULL,
  uf                    VARCHAR(30)   NULL,
  mwp                   DECIMAL(12,4) NULL,
  geracao_estimada_kwh  DECIMAL(14,2) NULL,
  pasta_usina_thopen    VARCHAR(200)  NULL COMMENT 'FATURA_USINA.pasta_usina das faturas antigas da Thopen',
  origem                VARCHAR(20)   NOT NULL DEFAULT 'acesso',
  atualizado_em         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_usina),
  KEY idx_dmu_ug (ug),
  KEY idx_dmu_inst (instalacao)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci""",
    """CREATE TABLE IF NOT EXISTS FT_USINAS_ACESSO_LANCAMENTOS (
  id                     BIGINT        NOT NULL AUTO_INCREMENT,
  id_usina               INT           NOT NULL,
  mes_referencia         CHAR(7)       NOT NULL COMMENT 'AAAA-MM',
  cliente_fatura         VARCHAR(250)  NULL,
  energia_gerada_kwh     DECIMAL(18,3) NULL,
  injetada_ponta_kwh     DECIMAL(18,3) NULL,
  injetada_fponta_kwh    DECIMAL(18,3) NULL,
  credito_mes_kwh        DECIMAL(18,3) NULL,
  demanda_contratada_rs  DECIMAL(15,2) NULL,
  tarifa_tusd_rs         DECIMAL(15,4) NULL,
  origem_lancamento      VARCHAR(30)   NULL,
  status_lancamento      VARCHAR(30)   NULL,
  link_pdf               VARCHAR(600)  NOT NULL,
  pdf_sha256             CHAR(64)      NULL,
  id_fatura              CHAR(16)      NULL COMMENT 'FATURA_USINA.id_fatura (NULL = PDF não extraído)',
  situacao_extracao      VARCHAR(40)   NULL COMMENT 'ja_na_base | extraida | pdf_com_senha | rejeitada | erro',
  obs                    VARCHAR(500)  NULL,
  baixado_em             DATETIME      NULL,
  conferido_visual       TINYINT       NOT NULL DEFAULT 0,
  conferido_em           DATETIME      NULL,
  capturado_em           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_fual_usina_mes_link (id_usina, mes_referencia, link_pdf(255)),
  KEY idx_fual_fatura (id_fatura)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci""",
]
COLUNAS_NOVAS = [('id_usina', 'INT NULL'), ('origem', "VARCHAR(20) NULL COMMENT 'NULL = zip da Thopen; acesso = plataforma Acesso'"),
                 ('link_pdf', 'VARCHAR(600) NULL')]


def num(s):
    if s in (None, ''):
        return None
    return float(str(s).replace('.', '').replace(',', '.'))


def mes(mmaaaa):
    m, a = mmaaaa.split('/')
    return f'{a}-{m}'


def extrair(caminho, fid, link):
    """Robô + mesma conferência do rodar.py. Devolve (json, situacao, obs)."""
    try:
        with base.abrir(caminho) as doc:
            if doc.needs_pass:
                return None, 'pdf_com_senha', 'PDF protegido por senha'
            txt = doc[0].get_text() if len(doc) else ''
            mod = next((m for m in TODOS if (m.detecta(txt) if m is light else m.detecta(txt, doc))), None)
            if mod is None:
                return None, 'rejeitada', 'layout não reconhecido'
            d = mod.parse(doc, fid, link)
    except Exception as e:  # noqa: BLE001
        return None, 'erro', f'{type(e).__name__}: {e}'[:500]
    probs, conf = conferir(d)
    d['extracao']['conferencias'] = conf
    d['extracao'].setdefault('parser', mod.__name__)
    if not d['itens'] and not d['extracao'].get('sem_itens_impressos'):
        probs.append('nenhum item lido')
    for campo in ['referencia.mes_referencia', 'totais.total_a_pagar', 'documento.nota_fiscal.numero',
                  'unidade_consumidora.uc', 'referencia.leitura_atual']:
        v = d
        for k in campo.split('.'):
            v = (v or {}).get(k)
        if v is None:
            probs.append(f'{campo} vazio')
    if d['extracao'].get('alerta_uc'):  # o leitor achou provas contraditórias de UC × nº do cliente
        probs.append('UC ambígua: ' + d['extracao']['alerta_uc'])
    d['extracao']['aceita'] = not probs
    d['extracao']['problemas'] = probs
    return d, ('extraida' if not probs else 'rejeitada'), '; '.join(probs)[:500] or None


def conferir_uc(cur, uid, ug, d, extra=None):
    """10/12/2026: a UC lida tem de bater com o cadastro (UG da plataforma), com o histórico da usina
    ou com uma allowlist por usina (uc_conhecidas no dados_acesso, p/ cadastros com a UC futura da ANEEL
    REN 1.095/2024 — ex.: CGH Novo Colorado tem UG=UC nova, mas faturas antigas trazem a UC antiga 2079364).
    Devolve None se ok, ou o motivo da recusa. Usina nova sem UG e sem histórico passa (1ª fatura define)."""
    uc = (d.get('unidade_consumidora') or {}).get('instalacao') or (d.get('unidade_consumidora') or {}).get('uc')
    so = lambda s: (re.sub(r'\D', '', str(s or '')).lstrip('0') or None)  # Coelba imprime 9.760.302.028-38
    cur.execute("SELECT DISTINCT uc FROM FATURA_USINA WHERE id_usina=%s AND tipo_documento='fatura_energia' AND uc IS NOT NULL", (uid,))
    hist = {so(r[0]) for r in cur.fetchall()}
    allow = {so(x) for x in (extra or [])}
    conhecidas = hist | allow | ({so(ug)} if ug else set())
    if not conhecidas or so(uc) in conhecidas:
        return None
    return f'UC lida {uc} não bate com a UG do cadastro ({ug}) nem com o histórico ({", ".join(sorted(h for h in hist if h))})'


def main(aplicar, dados_path=None):
    dados = json.load(open(dados_path or os.path.join(AQUI, 'dados_acesso.json'), encoding='utf-8'))
    pref = dados['prefixo_link']
    c = mysql.connector.connect(**carregar.DB)
    cur = c.cursor()
    agora = datetime.now()
    tocado = {'quando': agora.isoformat(timespec='seconds'), 'tabelas_criadas': [], 'colunas_criadas': [],
              'dm_usinas': [], 'faturas_novas': [], 'faturas_ligadas': [], 'lancamentos': 0}

    cur.execute("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() "
                "AND TABLE_NAME IN ('DM_USINAS','FT_USINAS_ACESSO_LANCAMENTOS')")
    existem = {r[0] for r in cur.fetchall()}
    cur.execute("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='FATURA_USINA'")
    cols_fu = {r[0] for r in cur.fetchall()}
    faltam_cols = [(n, t) for n, t in COLUNAS_NOVAS if n not in cols_fu]
    print('tabelas a criar:', [t for t in ('DM_USINAS', 'FT_USINAS_ACESSO_LANCAMENTOS') if t not in existem] or 'nenhuma')
    print('colunas a criar na FATURA_USINA:', [n for n, _ in faltam_cols] or 'nenhuma')
    if aplicar:
        for st in DDL:
            cur.execute(st)
        tocado['tabelas_criadas'] = [t for t in ('DM_USINAS', 'FT_USINAS_ACESSO_LANCAMENTOS') if t not in existem]
        if faltam_cols:
            cur.execute('ALTER TABLE FATURA_USINA ' + ', '.join(f'ADD COLUMN {n} {t}' for n, t in faltam_cols)
                        + (', ADD KEY idx_fu_id_usina (id_usina)' if 'id_usina' in dict(faltam_cols) else ''))
            tocado['colunas_criadas'] = [n for n, _ in faltam_cols]
        c.commit()

    for u in dados['usinas']:
        uid = u['id_usina']
        pasta = os.path.join(PASTAS, u['pasta_local'])
        instalacao = None
        lancs = []
        for mm, cli, ger, inj_p, inj_fp, cred, dem, tar, rel in u['lancamentos']:
            link = rel if rel.startswith('http') else pref + rel
            arq = os.path.join(pasta, mes(mm) + '.pdf')
            sha = hashlib.sha256(open(arq, 'rb').read()).hexdigest() if os.path.exists(arq) else None
            fid = sha[:16] if sha else None
            sit, obs, d = None, None, None
            if fid:
                cur.execute('SELECT instalacao FROM FATURA_USINA WHERE id_fatura=%s', (fid,))
                r = cur.fetchone()
                if r is not None:
                    sit = 'ja_na_base'
                    instalacao = instalacao or r[0]
            if sit is None:
                d, sit, obs = extrair(arq, fid, link) if fid else (None, 'erro', 'PDF não baixado')
                if sit == 'extraida' and 'id_usina' in cols_fu:
                    motivo = conferir_uc(cur, uid, u['ug'], d, u.get('uc_conhecidas'))
                    if motivo:
                        sit, obs = 'uc_diverge', motivo
                if GATE_SEFAZ and sit == 'extraida':  # Fase B: só grava a fatura se passar no gate SEFAZ
                    ver, mot, _det = avaliar_fatura(d)
                    if ver != 'GRAVARIA':
                        sit, obs = 'revisao_sefaz', ('gate: ' + mot)[:500]
            if d is not None and sit == 'extraida':
                instalacao = instalacao or (d.get('unidade_consumidora') or {}).get('instalacao')
            lancs.append(dict(mm=mm, cli=cli, ger=ger, inj_p=inj_p, inj_fp=inj_fp, cred=cred, dem=dem, tar=tar,
                              link=link, sha=sha, fid=fid if sit in ('ja_na_base', 'extraida') else None, sit=sit, obs=obs, d=d))
            print(f"  {u['nome']} {mm}: {sit}{' — ' + obs if obs else ''}"
                  + (f" | total {d['totais']['total_a_pagar']} itens {len(d['itens'])}" if d is not None else ''))

        if not aplicar:
            continue
        cur.execute('SELECT * FROM DM_USINAS WHERE id_usina=%s', (uid,))
        antes = cur.fetchone()
        if not SO_FATURAS:
          cur.execute("""INSERT INTO DM_USINAS (id_usina,nome,projeto,distribuidora,ug,instalacao,finalidade,situacao,fonte,titular,
                       cidade,uf,mwp,geracao_estimada_kwh,pasta_usina_thopen,origem) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'acesso')
                       ON DUPLICATE KEY UPDATE nome=VALUES(nome),projeto=VALUES(projeto),distribuidora=VALUES(distribuidora),ug=VALUES(ug),
                       instalacao=COALESCE(VALUES(instalacao),instalacao),finalidade=VALUES(finalidade),situacao=VALUES(situacao),
                       fonte=VALUES(fonte),titular=VALUES(titular),cidade=VALUES(cidade),uf=VALUES(uf),mwp=VALUES(mwp),
                       geracao_estimada_kwh=VALUES(geracao_estimada_kwh),pasta_usina_thopen=VALUES(pasta_usina_thopen)""",
                    (uid, u['nome'], u['projeto'], u['distribuidora'], u['ug'], instalacao, u['finalidade'], u['situacao'], u['fonte'],
                     u['titular'], u['cidade'], u['uf'], u['mwp'], u['geracao_estimada_kwh'], u['pasta_usina_thopen']))
        if not SO_FATURAS:
            tocado['dm_usinas'].append({'id_usina': uid, 'existia': antes is not None})

        for l in lancs:
            if l['sit'] == 'ja_na_base':
                cur.execute('SELECT id_usina, link_pdf FROM FATURA_USINA WHERE id_fatura=%s', (l['fid'],))
                iu, lk = cur.fetchone()
                cur.execute('UPDATE FATURA_USINA SET id_usina=COALESCE(id_usina,%s), link_pdf=COALESCE(link_pdf,%s) WHERE id_fatura=%s',
                            (uid, l['link'], l['fid']))
                tocado['faturas_ligadas'].append({'id_fatura': l['fid'], 'id_usina_antes': iu, 'link_pdf_antes': lk})
            elif l['sit'] == 'extraida':
                cab, filhos = carregar.montar(l['d'], {})
                cab.update({'caminho': l['link'][:500], 'pasta_usina': u['nome'], 'arquivo': os.path.basename(l['link'])[:300],
                            'link_drive': None, 'id_usina': uid, 'origem': 'acesso', 'link_pdf': l['link'], 'metodo': 'robo'})
                cols = list(cab)
                # nunca sobrescreve: id novo (checado acima); INSERT puro falha se aparecer no meio do caminho
                cur.execute(f"INSERT INTO FATURA_USINA ({','.join(cols)}) VALUES ({','.join(['%s'] * len(cols))})", [cab[k] for k in cols])
                for tab, linhas in filhos.items():
                    if linhas:
                        ks = ['id_fatura'] + list(linhas[0])
                        cur.executemany(f"INSERT INTO {tab} ({','.join(ks)}) VALUES ({','.join(['%s'] * len(ks))})",
                                        [[l['fid']] + [x.get(k) for k in ks[1:]] for x in linhas])
                tocado['faturas_novas'].append(l['fid'])
            cur.execute("""INSERT INTO FT_USINAS_ACESSO_LANCAMENTOS (id_usina,mes_referencia,cliente_fatura,energia_gerada_kwh,
                           injetada_ponta_kwh,injetada_fponta_kwh,credito_mes_kwh,demanda_contratada_rs,tarifa_tusd_rs,origem_lancamento,
                           status_lancamento,link_pdf,pdf_sha256,id_fatura,situacao_extracao,obs,baixado_em)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'Automática','Ativo',%s,%s,%s,%s,%s,%s)
                           ON DUPLICATE KEY UPDATE cliente_fatura=VALUES(cliente_fatura),energia_gerada_kwh=VALUES(energia_gerada_kwh),
                           injetada_ponta_kwh=VALUES(injetada_ponta_kwh),injetada_fponta_kwh=VALUES(injetada_fponta_kwh),
                           credito_mes_kwh=VALUES(credito_mes_kwh),demanda_contratada_rs=VALUES(demanda_contratada_rs),
                           tarifa_tusd_rs=VALUES(tarifa_tusd_rs),pdf_sha256=VALUES(pdf_sha256),id_fatura=VALUES(id_fatura),
                           situacao_extracao=VALUES(situacao_extracao),obs=VALUES(obs)""",
                        (uid, mes(l['mm']), l['cli'], num(l['ger']), num(l['inj_p']), num(l['inj_fp']), num(l['cred']), num(l['dem']),
                         num(l['tar']), l['link'], l['sha'], l['fid'], l['sit'], l['obs'], agora))
            tocado['lancamentos'] += 1

        if u['pasta_usina_thopen'] and not SO_FATURAS:
            cur.execute('SELECT id_fatura FROM FATURA_USINA WHERE pasta_usina=%s AND id_usina IS NULL', (u['pasta_usina_thopen'],))
            outras = [r[0] for r in cur.fetchall()]
            if outras:
                cur.execute(f"UPDATE FATURA_USINA SET id_usina=%s WHERE id_fatura IN ({','.join(['%s'] * len(outras))})", [uid] + outras)
                tocado['faturas_ligadas'] += [{'id_fatura': f, 'id_usina_antes': None, 'link_pdf_antes': None, 'so_id_usina': True} for f in outras]
        c.commit()
        print(f"  {u['nome']}: gravado (instalação {instalacao})")

    if aplicar:
        stamp = agora.strftime('%Y%m%d_%H%M%S')
        os.makedirs(os.path.join(AQUI, 'backups'), exist_ok=True)
        json.dump(tocado, open(os.path.join(AQUI, 'backups', f'acesso_carga_{stamp}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        with open(os.path.join(AQUI, 'backups', f'desfazer_{stamp}.sql'), 'w', encoding='utf-8') as f:
            f.write(f'-- Desfaz a carga Acesso de {tocado["quando"]}\n')
            nov = tocado['faturas_novas']
            if nov:
                ids = ','.join(f"'{x}'" for x in nov)
                for t in FILHAS:
                    f.write(f'DELETE FROM {t} WHERE id_fatura IN ({ids});\n')
                f.write(f"DELETE FROM FATURA_USINA WHERE origem='acesso' AND id_fatura IN ({ids});\n")
            for x in tocado['faturas_ligadas']:
                f.write(f"UPDATE FATURA_USINA SET id_usina={x['id_usina_antes'] if x['id_usina_antes'] is not None else 'NULL'}"
                        + ('' if x.get('so_id_usina') else f", link_pdf={'NULL' if x['link_pdf_antes'] is None else repr(x['link_pdf_antes'])}")
                        + f" WHERE id_fatura='{x['id_fatura']}';\n")
            for u in dados['usinas']:  # só os lançamentos desta carga (os anteriores da usina ficam)
                for l in u['lancamentos']:
                    lk = l[8] if l[8].startswith('http') else pref + l[8]
                    f.write(f"DELETE FROM FT_USINAS_ACESSO_LANCAMENTOS WHERE id_usina={int(u['id_usina'])} AND mes_referencia='{mes(l[0])}' AND link_pdf='{lk}';\n")
            f.write('DELETE FROM DM_USINAS WHERE id_usina IN (%s);\n' % ','.join(str(x['id_usina']) for x in tocado['dm_usinas'] if not x['existia']) if any(not x['existia'] for x in tocado['dm_usinas']) else '')
            f.write('-- estrutura (só se quiser voltar 100%):\n')
            if tocado['tabelas_criadas']:
                f.write(''.join(f'-- DROP TABLE {t};\n' for t in tocado['tabelas_criadas']))
            if tocado['colunas_criadas']:
                f.write('-- ALTER TABLE FATURA_USINA ' + ', '.join(f'DROP COLUMN {n}' for n in tocado['colunas_criadas']) + ';\n')
        print(f'backup: backups/acesso_carga_{stamp}.json  desfazer: backups/desfazer_{stamp}.sql')
    print('APLICADO' if aplicar else 'SIMULAÇÃO (nada gravado)', '| faturas novas:', len(tocado['faturas_novas']),
          '| ligadas:', len(tocado['faturas_ligadas']), '| lançamentos:', tocado['lancamentos'])


if __name__ == '__main__':
    dp = None
    if '--dados' in sys.argv:
        dp = sys.argv[sys.argv.index('--dados') + 1]
    main('--aplicar' in sys.argv, dp)
