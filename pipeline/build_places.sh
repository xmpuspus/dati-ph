#!/usr/bin/env bash
# Rebuild the places in places.json: open pictures (six places at a time), alignment, merge.
# Usage: pipeline/build_places.sh [place ...]
set -euo pipefail
cd "$(dirname "$0")/.."
places=("$@")
if [[ ${#places[@]} -eq 0 ]]; then
  read -r -a places <<< "$(.venv/bin/python -c 'import json; print(*(p["id"] for p in json.load(open("pipeline/places.json"))["places"]))')"
fi
mkdir -p tmp
printf '%s\n' "${places[@]}" |
  xargs -P 6 -I{} sh -c '.venv/bin/python pipeline/fetch_open.py "$1" > "tmp/fetch-$1.log" 2>&1' _ {}
.venv/bin/python pipeline/align_all.py "${places[@]}" > tmp/align.log
.venv/bin/python pipeline/merge.py "${places[@]}" > tmp/merge.log
cat tmp/merge.log
