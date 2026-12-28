#!/usr/bin/env bash
# job_leitor_fde.sh — leitor próprio da CPFL Piratininga e da Enel SP (leitor_fde/rotina.py), chamado pelos jobs do
# pdf_pipeline logo depois da extração e dentro do lock deles. Corrige só fatura que passa na trava; o antes e o depois
# ficam em FT_LEITOR_FDE. Para desligar sem deploy: SURE_LEITOR_FDE=0 no ambiente do cron.
# Uso manual (só mostra, não grava):  python3 worker/leitor_fde/rotina.py --simular
set -uo pipefail

BUNDLE="$(cd "$(dirname "$0")" && pwd)"
PYTHON="${SURE_PYTHON:-python3}"
LOG="${SURE_LEITOR_FDE_LOG:-$BUNDLE/leitor_fde.log}"
[ "${SURE_LEITOR_FDE:-1}" = "0" ] && exit 0
. "$BUNDLE/rotina_lib.sh"

rotina_inicio leitor_fde "Piratininga e Enel SP: faturas novas do pdf_pipeline"
PYTHONUTF8=1 "$PYTHON" "$BUNDLE/leitor_fde/rotina.py" >> "$LOG" 2>&1
RC=$?
rotina_fim "$RC" "$(tail -n 1 "$LOG" 2>/dev/null | cut -c1-400)"
exit "$RC"
