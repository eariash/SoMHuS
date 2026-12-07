#!/usr/bin/env bash
# Regenera los productos del visor y los sube a GitHub.
# Uso: ./publicar.sh [carpeta_datos_de_PolarisDiario]
set -euo pipefail
cd "$(dirname "$0")"
if [ $# -gt 0 ]; then python3 scripts/resumir.py --origen "$1"; else python3 scripts/resumir.py; fi
git add docs/data
if git diff --cached --quiet; then echo "Sin cambios en los datos."; exit 0; fi
git commit -m "Datos $(date '+%Y-%m-%d %H:%M')"
git push
