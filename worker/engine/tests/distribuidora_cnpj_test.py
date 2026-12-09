"""09/12/2026 — trava da gravação na FDE: CNPJ e nome da distribuidora conferidos contra o emitente da chave NF3e.

Casos reais: 13.004 linhas com o CNPJ da distribuidora no cpf_cnpj do cliente (07/12) e 2.093 faturas emitidas
pela CEEE (08.467.115) gravadas como "Equatorial Pará" (08/12). Roda sem banco: python tests/distribuidora_cnpj_test.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from atualizar_colunas_db import _cnpj_e_distribuidora, _cpf_cnpj_cliente, _distribuidora_conferida  # noqa: E402

# chave NF3e de 44 dígitos com emitente CEEE 08.467.115/0001-00 (dígitos 7-20); o resto é enchimento
CHAVE_CEEE = "43" + "2611" + "08467115000100" + "66" + "001" + "000123456" + "1" + "12345678" + "9"
assert len(CHAVE_CEEE) == 44
# emitente fora do catálogo (raiz 11222333) — só a chave sabe que é a distribuidora
CHAVE_FORA = "15" + "2611" + "11222333000181" + "66" + "001" + "000123456" + "1" + "12345678" + "9"


def out(nome=None, chave=None, cnpj_emissor=None, cnpj_cliente=None):
    return {
        "distribuidora": {"razao_social": nome, "cnpj_emissor": cnpj_emissor},
        "nota_fiscal": {"chave_acesso": chave},
        "cliente": {"cnpj": cnpj_cliente},
    }


falhas = []


def confere(desc, obtido, esperado):
    if obtido != esperado:
        falhas.append(f"{desc}: obtido={obtido!r} esperado={esperado!r}")


# ── nome da distribuidora ──
o = out("Equatorial Pará", CHAVE_CEEE)
confere("CEEE gravada como Equatorial Pará → troca", _distribuidora_conferida(o), "Equatorial CEEE")
confere("marca a correção", (o.get("_distribuidora_corrigida_chave") or {}).get("lido"), "Equatorial Pará")
confere("nome certo fica", _distribuidora_conferida(out("CEEE Equatorial", CHAVE_CEEE)), "CEEE Equatorial")
confere("razão social fora do catálogo fica",
        _distribuidora_conferida(out("Companhia Estadual de Distribuição de Energia Elétrica", CHAVE_CEEE)),
        "Companhia Estadual de Distribuição de Energia Elétrica")
confere("sem nome usa o catálogo", _distribuidora_conferida(out(None, CHAVE_CEEE)), "Equatorial CEEE")
confere("sem chave e sem emissor fica", _distribuidora_conferida(out("Equatorial Pará")), "Equatorial Pará")
confere("emitente fora do catálogo fica", _distribuidora_conferida(out("Equatorial Pará", CHAVE_FORA)), "Equatorial Pará")
confere("vale o cnpj_emissor sem chave",
        _distribuidora_conferida(out("Equatorial Pará", None, "08.467.115/0001-00")), "Equatorial CEEE")

# ── CNPJ do cliente ──
confere("CNPJ do emitente da chave é da distribuidora", _cnpj_e_distribuidora("11222333000181", out(chave=CHAVE_FORA)), True)
confere("CNPJ de cliente comum não é", _cnpj_e_distribuidora("12345678000195", out(chave=CHAVE_FORA)), False)
o = out(chave=CHAVE_FORA, cnpj_cliente="11.222.333/0001-81")
confere("cliente com o CNPJ do emitente não grava", _cpf_cnpj_cliente(o["cliente"], o), None)

if falhas:
    print("FALHOU:")
    for f in falhas:
        print(" -", f)
    sys.exit(1)
print("ok — distribuidora/CNPJ conferidos contra a chave (12 casos)")
