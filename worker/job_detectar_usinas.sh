#!/usr/bin/env bash
# job_detectar_usinas.sh — Estágio 1 do detector diário (Acesso Energia / Thopen).
# Loga no portal (headless), lê os lançamentos das NOSSAS usinas (DM_USINAS) e compara
# com FT_USINAS_ACESSO_LANCAMENTOS → aponta FATURAS NOVAS. SÓ LEITURA: não baixa, não
# extrai, não grava fatura. O relatório datado fica em usinas/tools/deteccao/ e o resumo
# vai pro log e pra tela Tarefas (rotina_fim). Os estágios 2 (coleta+extração) e 3 (SEFAZ)
# consomem o relatório depois.
#
# Secrets (defina no ambiente do worker / arquivo de env do SURE, nunca no Git):
#   THOPEN_USER, THOPEN_PASS
# Opcionais: THOPEN_URL (default https://rzk.acessoenergia.com.br), SURE_IA_DIR.
set -uo pipefail

BUNDLE="$(cd "$(dirname "$0")" && pwd)"
REPO="${SURE_REPO:-$(dirname "$BUNDLE")}"
TOOLS="$BUNDLE/usinas/tools"
PYTHON="${SURE_PYTHON:-python3}"
# detectar.py -> pdf_pipeline importa fitz e usa mysql.connector; o python3 do sistema não tem.
# Reusa o venv do OCR (worker/.venv_ocr), que já traz fitz + mysql.connector (mesmo padrão do
# job_ocr_sem_texto.sh). O Playwright é instalado dentro desse venv.
VENV="${SURE_OCR_VENV:-$BUNDLE/.venv_ocr}"
[ -x "$VENV/bin/python" ] && PYTHON="$VENV/bin/python"
LOG="${SURE_DETECTAR_LOG:-$BUNDLE/detectar_usinas.log}"
LOCK="/tmp/sure_detectar_usinas.lock"

# pdf_pipeline (conexão do banco) — mesma resolução dos outros jobs
if [ -z "${SURE_IA_DIR:-}" ] && [ -f "$BUNDLE/engine/pdf_pipeline.py" ]; then
  export SURE_IA_DIR="$BUNDLE/engine"
else
  export SURE_IA_DIR="${SURE_IA_DIR:-$REPO/ia/Copia/essencial}"
fi

ts() { date '+%Y-%m-%d %H:%M:%S'; }
log() { echo "[$(ts)] $*" >> "$LOG"; }

exec 8>"$LOCK" || exit 0
flock -n 8 || { log "já em execução — pulando."; exit 0; }
. "$BUNDLE/rotina_lib.sh"; rotina_inicio detectar_usinas "detector diário de faturas novas (Thopen)"

# secrets do Thopen (fora do Git): crie na VPS $BUNDLE/.env.detector com
#   export THOPEN_USER='...'
#   export THOPEN_PASS='...'
[ -f "$BUNDLE/.env.detector" ] && . "$BUNDLE/.env.detector"

if [ -z "${THOPEN_USER:-}" ] || [ -z "${THOPEN_PASS:-}" ]; then
  log "faltam THOPEN_USER/THOPEN_PASS no ambiente — abortando."
  rotina_fim 1 "faltam credenciais THOPEN_USER/THOPEN_PASS"
  exit 0
fi

# Playwright + Chromium (uma vez). Chromium precisa das libs do sistema: se faltarem,
# rode uma vez como root na VPS:  python3 -m playwright install --with-deps chromium
if ! "$PYTHON" -c 'import playwright' >/dev/null 2>&1; then
  log "playwright ausente — instalando…"
  "$PYTHON" -m pip install --quiet playwright >> "$LOG" 2>&1 \
    || log "aviso: pip install playwright falhou"
fi
if ! "$PYTHON" -c 'import playwright; from playwright.sync_api import sync_playwright' >/dev/null 2>&1; then
  log "playwright não importável — abortando (rode na VPS: $PYTHON -m pip install playwright && $PYTHON -m playwright install --with-deps chromium)"
  rotina_fim 1 "playwright indisponível"
  exit 0
fi
# garante o browser baixado (idempotente; barato se já existe)
"$PYTHON" -m playwright install chromium >> "$LOG" 2>&1 || log "aviso: playwright install chromium retornou erro"

log "rodando detector (python=$PYTHON, SURE_IA_DIR=$SURE_IA_DIR)…"
cd "$TOOLS" || { log "pasta não encontrada: $TOOLS"; rotina_fim 1 "pasta não encontrada: $TOOLS"; exit 0; }
HEADLESS=1 PYTHONUTF8=1 "$PYTHON" -I -X utf8 detectar_vps.py >> "$LOG" 2>&1
RC=$?
# detectar.py devolve 10 quando há novidade, 0 quando nada novo — ambos = sucesso do job.
if [ "$RC" -eq 10 ]; then
  NOV="$(ls -t "$TOOLS"/deteccao/relatorio_*.txt 2>/dev/null | head -1)"
  RESUMO="$(grep -E 'FATURAS NOVAS:|USINAS NOVAS:' "$NOV" 2>/dev/null | tr '\n' ' ')"
  log "NOVIDADE detectada. $RESUMO"
  rotina_fim 0 "detector: NOVIDADE — $RESUMO"
elif [ "$RC" -eq 0 ]; then
  log "sem novidade."
  rotina_fim 0 "detector: sem faturas novas"
else
  log "detector falhou (rc=$RC) — ver $LOG"
  rotina_fim "$RC" "detector falhou (rc=$RC)"
fi
exit 0
