#!/usr/bin/env bash
# Rebuild the five places: open pictures, alignment, merge.
# Usage: pipeline/build_places.sh [place ...]
set -euo pipefail
cd "$(dirname "$0")/.."
places=("$@")
[[ ${#places[@]} -eq 0 ]] && places=(pinatubo manila subic taal bulacan)
mkdir -p tmp
pids=()
for p in "${places[@]}"; do
  .venv/bin/python pipeline/fetch_open.py "$p" > "tmp/fetch-$p.log" 2>&1 &
  pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done
.venv/bin/python pipeline/align_all.py "${places[@]}" > tmp/align.log
.venv/bin/python pipeline/merge.py "${places[@]}" > tmp/merge.log
cat tmp/merge.log
