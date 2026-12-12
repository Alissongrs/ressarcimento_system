#!/usr/bin/env bash
# job_processar_usinas.sh — Fase B (Estágio 2+3) do pipeline de usinas (Acesso Energia / Thopen).
# Consome o relatório do detector (job_detectar_usinas.sh), raspa as URLs dos meses NOVOS,
# baixa os PDFs, extrai com o robô de layouts e grava com GATE_SEFAZ (reconciliação NF3e ao vivo):
# grava as GRAVARIA, retém as SEGURA (nota substituída/divergente) como revisao_sefaz.
#
# DRY-RUN por padrão (nada grava). Para GRAVAR de verdade, defina no ambiente:  SURE_USINAS_APLICAR=1
#
# Secrets (no ambiente do worker / .env.detector, nunca no Git): THOPEN_USER, THOPEN_PASS
# Opcionais: THOPEN_URL, SURE_IA_DIR, SURE_USINAS_PDFS (onde baixa os PDFs).
set -uo pipefail

BUNDLE="$(cd "$(dirname "$0")" && pwd)"
REPO="${SURE_REPO:-$(dirname "$BUNDLE")}"
TOOLS="$BUNDLE/usinas/tools"
ACESSO="$TOOLS/acesso"
PYTHON="${SURE_PYTHON:-python3}"
# mesmo venv do OCR/detector (fitz + mysql.connector + playwright + requests)
VENV="${SURE_OCR_VENV:-$BUNDLE/.venv_ocr}"
[ -x "$VENV/bin/python" ] && PYTHON="$VENV/bin/python"
LOG="${SURE_PROCESSAR_LOG:-$BUNDLE/processar_usinas.log}"
LOCK="/tmp/sure_processar_usinas.lock"

# banco (pdf_pipeline) — mesma resolução dos outros jobs
if [ -z "${SURE_IA_DIR:-}" ] && [ -f "$BUNDLE/engine/pdf_pipeline.py" ]; then
  export SURE_IA_DIR="$BUNDLE/engine"
else
  export SURE_IA_DIR="${SURE_IA_DIR:-$REPO/ia/Copia/essencial}"
fi
# SEFAZ (gate) e pastas da árvore das usinas
export SURE_ENGINE_DIR="${SURE_ENGINE_DIR:-$BUNDLE/engine}"
export USINAS_TOOLS="$TOOLS"
export USINAS_EXTRATOR="$BUNDLE/usinas/extrator"
export FATURAS_USINAS_DIR="${SURE_USINAS_PDFS:-$BUNDLE/usinas_faturas_acesso}"
mkdir -p "$FATURAS_USINAS_DIR"

ts() { date '+%Y-%m-%d %H:%M:%S'; }
log() { echo "[$(ts)] $*" >> "$LOG"; }

exec 8>"$LOCK" || exit 0
flock -n 8 || { log "já em execução — pulando."; exit 0; }
. "$BUNDLE/rotina_lib.sh"; rotina_inicio processar_usinas "Fase B: coleta+extração+SEFAZ das faturas novas (Thopen)"

[ -f "$BUNDLE/.env.detector" ] && . "$BUNDLE/.env.detector"
if [ -z "${THOPEN_USER:-}" ] || [ -z "${THOPEN_PASS:-}" ]; then
  log "faltam THOPEN_USER/THOPEN_PASS — abortando."
  rotina_fim 1 "faltam credenciais THOPEN_USER/THOPEN_PASS"
  exit 0
fi

# Playwright (idempotente; o detector já costuma ter instalado)
if ! "$PYTHON" -c 'import playwright; from playwright.sync_api import sync_playwright' >/dev/null 2>&1; then
  log "playwright indisponível — abortando (rode na VPS: $PYTHON -m pip install playwright && $PYTHON -m playwright install --with-deps chromium)"
  rotina_fim 1 "playwright indisponível"
  exit 0
fi
"$PYTHON" -m playwright install chromium >> "$LOG" 2>&1 || log "aviso: playwright install chromium retornou erro"

APLICAR=""
[ "${SURE_USINAS_APLICAR:-0}" = "1" ] && APLICAR="--aplicar"
MODO="dry-run"; [ -n "$APLICAR" ] && MODO="APLICAR (gravando)"

log "rodando Fase B ($MODO, python=$PYTHON, pdfs=$FATURAS_USINAS_DIR)…"
cd "$ACESSO" || { log "pasta não encontrada: $ACESSO"; rotina_fim 1 "pasta não encontrada: $ACESSO"; exit 0; }
HEADLESS=1 PYTHONUTF8=1 "$PYTHON" -I -X utf8 processar_novas.py $APLICAR >> "$LOG" 2>&1
RC=$?
if [ "$RC" -eq 0 ]; then
  RESUMO="$(grep -E 'novas.json:|faturas novas:|SIMULAÇÃO|GRAVADO|nada a processar' "$LOG" 2>/dev/null | tail -2 | tr '\n' ' ')"
  log "Fase B ok ($MODO). $RESUMO"
  rotina_fim 0 "Fase B ($MODO): $RESUMO"
else
  log "Fase B falhou (rc=$RC) — ver $LOG"
  rotina_fim "$RC" "Fase B falhou (rc=$RC)"
fi
exit 0
