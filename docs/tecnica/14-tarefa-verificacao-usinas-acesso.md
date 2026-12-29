# Tarefa: verificação diária de usinas, faturas e anexos novos no portal Acesso (Thopen)

Instruções para outro chat. Para começar, peça:

> Leia `docs/tecnica/14-tarefa-verificacao-usinas-acesso.md` e faça a tarefa. Não grave no banco e não faça push sem o meu OK.

## O que o usuário quer

Que a verificação feita à mão em 29/12/2026 vire uma rotina de **Tarefas do sistema → Rotinas**: todo dia, comparar o
portal com o nosso banco e mostrar o que falta de **usinas, faturas e anexos**.

## O que já existe (não criar do zero)

| Rotina | Horário | Arquivos |
|---|---|---|
| `detectar_usinas` | 06:00 | `worker/job_detectar_usinas.sh`, `worker/usinas/tools/detectar_vps.py`, `detectar.py` |
| `processar_usinas` | 06:30 | `worker/job_processar_usinas.sh`, `worker/usinas/tools/acesso/processar_novas.py`, `coletar_vps.py`, `carregar_acesso.py`, `gate_sefaz.py` |

As duas já estão em `backend/saude/saude.go` e aparecem no cartão "Rotinas" (`FT_ROTINAS_EXECUCOES`).

## O que está errado hoje

1. **A comparação usa a tabela errada.** `conhecidos_db()` em `detectar.py` só lê `FT_USINAS_ACESSO_LANCAMENTOS`
   (499 linhas em 29/12). As faturas estão em `FATURA_USINA` (3.773 linhas). Resultado: "FATURAS NOVAS: 4186" em 27 e
   28/12, quando a conferência à mão achou 653.
2. **A carga falha.** `processar_usinas` terminou com erro (rc=1) em 27, 28 e 29/12; em 27 e 28 depois de cerca de 8 h.
   O log do servidor não foi lido; tentar buscar as 4.186 é a causa provável, a confirmar.
3. **O detector também falhou em 29/12** (rc=1, em 11 segundos). Causa não verificada.
4. **A conferência da UC recusa fatura certa.** `conferir_uc()` em `carregar_acesso.py` só olha o histórico por
   `id_usina`, mas 3.293 linhas da `FATURA_USINA` têm `id_usina` vazio. O cadastro traz a UC nova da ANEEL e a fatura
   antiga traz a UC antiga. Em 29/12 isso barrou 175 faturas.
5. **Anexos não são verificados** por rotina nenhuma.

## O que fazer

1. Em `conhecidos_db()`, considerar conhecida a fatura que estiver em qualquer uma destas fontes:
   - `FATURA_USINA.link_pdf` (comparar só o caminho, sem `?...`);
   - `FATURA_USINA` pelo par usina + mês, achando a usina por `id_usina` ou, se vazio, por
     `pasta_usina` = `DM_USINAS.nome` ou `DM_USINAS.pasta_usina_thopen`;
   - `FT_USINAS_ACESSO_LANCAMENTOS` (como hoje).
2. Ignorar lançamento manual sem PDF (628 meses em 29/12): contar à parte, não como fatura nova.
3. Depois de baixar, checar repetição pelo conteúdo (`sha256[:16]` = `id_fatura`) e por `nf_chave_acesso`.
4. Em `conferir_uc()`, incluir no histórico as linhas com `id_usina` vazio e `pasta_usina` da mesma usina.
5. Verificar anexos: aba "Anexos" de cada usina × `DM_USINAS_DOCUMENTOS` (única por `id_usina` + `nome_arquivo`).
6. Limitar cada rodada (sugestão: 100 faturas) e gravar usina a usina, para uma falha não perder o dia.
7. Resumo da rotina em uma linha: `usinas novas: N | faturas novas: N | anexos novos: N | recusadas: N`.
8. Teste: 626 das 653 foram gravadas em 29/12 à tarde. O detector tem de achar cerca de 27 (9 recusadas, 16 com senha e
   2 gravadas em pasta de outra usina) mais o que entrou no portal depois disso, não milhares.
9. Usar `SO_FATURAS=1` no `carregar_acesso.py`: grava só fatura nova e lançamento, sem mexer no cadastro nem nas antigas.

## Armadilhas do portal

- Lançamentos abrem com 10 linhas; trocar o seletor para 50 e ler também a página 2.
- Anexos têm 10 por página, botão "Próxima". Esperar a linha mudar antes de ler; ler cedo perdeu 4 anexos em 23/12.
- Ao trocar de usina a tabela anterior continua na tela por um instante. Esperar o conteúdo mudar e ficar estável.
- O PDF abre num iframe e os modais fechados deixam o iframe antigo: usar só o que acabou de surgir.
- Sinal de erro de leitura: o mesmo link em duas usinas ou dois meses.
- 16 PDFs têm senha. Não tentar quebrar; listar para o usuário.

## Regras

- Banco: consulta é livre; **qualquer gravação só com OK do usuário** e com backup antes.
- Push e deploy são do usuário. Não acessar a VPS; a instalação do agendamento também fica com ele.
- Não ler nem imprimir senhas ou tokens (inclusive a coluna `Senha_Site` da `Nova_Tab_UC`, no banco de origem).
- O login no portal é do usuário. A rotina usa as credenciais que ele já deixou no servidor.
- Antes de dizer que está pronto: testes de Python dos leitores e, se mexer no Go, `gofmt`, `go vet`, `golangci-lint` e `go test`.

## Material de 29/12/2026

Em `C:\claro_bf\us29`: `novas.json` (653 faturas e links), `baixados.json`, `fat\` (PDFs por usina e mês),
`robo\` (extração), `oai\` (leitura da OpenAI), `comp.json` (comparação), `dup.json` (repetição e prova da UC).
