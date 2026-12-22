#!/usr/bin/env bash
# run_worker.sh — aciona o WORKER TIER-2 (claude -p headless) na VPS.
# Chamado pelo cron. Só dispara o Claude se houver fila (has_work.py) e nunca roda
# duas instâncias ao mesmo tempo (flock). O worker processa a fila e encerra.
# Autorizado por Alisson (agente autônomo, somente leitura nos dados de negócio).
set -uo pipefail

REPO="${SURE_REPO:-/opt/ressarcimento/ressarcimento_system}"
WORKER_DIR="$REPO/worker"
PROMPT_FILE="${SURE_PROMPT:-$WORKER_DIR/PROMPT_WORKER.md}"
LOG="${SURE_WORKER_LOG:-$WORKER_DIR/worker.log}"
LOCK="${SURE_WORKER_LOCK:-/tmp/sure_worker.lock}"
PYTHON="${SURE_PYTHON:-python3}"
CLAUDE_BIN="${SURE_CLAUDE_BIN:-$(command -v claude || echo claude)}"
MAX_SECONDS="${SURE_WORKER_TIMEOUT:-900}"
CLAUDE_FLAGS="${SURE_CLAUDE_FLAGS:---permission-mode bypassPermissions --allowedTools Bash,Read,Grep,Glob,Write}"

ts() { date '+%Y-%m-%d %H:%M:%S'; }
log() { echo "[$(ts)] $*" >> "$LOG"; }

exec 9>"$LOCK" || exit 0
if ! flock -n 9; then log "já em execução — pulando."; exit 0; fi
cd "$REPO" || { log "repo não encontrado: $REPO"; exit 0; }
. "$WORKER_DIR/rotina_lib.sh"; rotina_ping worker

# 22/12/2026 — o cron chama a cada minuto e o script confere a fila a cada ~10 s dentro do minuto:
# um pedido livre começa a ser atendido em segundos, não em até 3 min. Quando uma rodada falha, ou
# termina sem baixar a fila, espera 3, 6, 12… até 60 min antes de tentar de novo.
ESPERA="${SURE_WORKER_ESPERA:-$WORKER_DIR/.worker_espera}"   # "<não antes de (epoch)> <falhas seguidas>"
JANELA="${SURE_WORKER_JANELA:-50}"
PASSO="${SURE_WORKER_PASSO:-10}"

fila() { PYTHONUTF8=1 "$PYTHON" "$WORKER_DIR/has_work.py" 2>>"$LOG"; }

NAO_ANTES=0; FALHAS=0
[ -f "$ESPERA" ] && read -r NAO_ANTES FALHAS < "$ESPERA"
case "$NAO_ANTES$FALHAS" in *[!0-9]*|"") NAO_ANTES=0; FALHAS=0;; esac
[ "$(date +%s)" -lt "$NAO_ANTES" ] && exit 0

FIM=$(( $(date +%s) + JANELA ))
while :; do
  N="$(fila)"; RC=$?
  if [ $RC -gt 1 ]; then log "has_work falhou (rc=$RC) — abortando."; exit 0; fi
  if [ $RC -eq 0 ]; then
    log "fila com $N pedido(s) — acionando worker…"
    rotina_inicio worker "fila com $N pedido(s)"
    # shellcheck disable=SC2086
    timeout "$MAX_SECONDS" "$CLAUDE_BIN" -p $CLAUDE_FLAGS < "$PROMPT_FILE" >> "$LOG" 2>&1; RC=$?
    RESTAM="$(fila)"; RCF=$?; [ $RCF -gt 1 ] && RESTAM=0
    if [ $RC -eq 124 ]; then MSG="worker excedeu ${MAX_SECONDS}s (timeout)"
    elif [ $RC -ne 0 ]; then MSG="worker terminou com erro (rc=$RC): $(tail -n 1 "$LOG" | cut -c1-300)"
    elif [ "${RESTAM:-0}" -ge "$N" ]; then RC=1; MSG="worker terminou sem baixar a fila ($RESTAM pedido(s))"
    else MSG="worker concluiu a rodada: $N pedido(s)"; fi
    log "$MSG."
    rotina_fim "$RC" "$MSG"
    if [ $RC -ne 0 ]; then
      FALHAS=$((FALHAS + 1)); [ "$FALHAS" -gt 6 ] && FALHAS=6
      MIN=$((3 * (1 << (FALHAS - 1)))); [ "$MIN" -gt 60 ] && MIN=60
      echo "$(( $(date +%s) + MIN * 60 )) $FALHAS" > "$ESPERA"
      log "nova tentativa em $MIN min."
      exit 0
    fi
    rm -f "$ESPERA"; FALHAS=0
  fi
  [ $(( $(date +%s) + PASSO )) -ge "$FIM" ] && exit 0
  sleep "$PASSO"
done
