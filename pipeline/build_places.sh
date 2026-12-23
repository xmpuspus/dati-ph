#!/usr/bin/env bash
# Rebuild the places in places.json: open pictures (six places at a time), alignment, merge, small copies.
# A place that fails does not stop the others. The run names it, and ends with exit code 1.
# Usage: pipeline/build_places.sh [place ...]
set -euo pipefail
cd "$(dirname "$0")/.."
places=("$@")
if [[ ${#places[@]} -eq 0 ]]; then
  read -r -a places <<< "$(.venv/bin/python -c 'import json; print(*(p["id"] for p in json.load(open("pipeline/places.json"))["places"]))')"
fi
mkdir -p tmp
status=0
# old_landsat.py does nothing for a place that has a spy photo.
unread=$(printf '%s\n' "${places[@]}" |
  xargs -P 6 -I{} sh -c '{
    .venv/bin/python pipeline/fetch_open.py "$1" && .venv/bin/python pipeline/old_landsat.py "$1"
  } > "tmp/fetch-$1.log" 2>&1 || echo "$1"' _ {} | sort)
good=()
for place in "${places[@]}"; do
  grep -qxF -- "$place" <<< "$unread" || good+=("$place")
done
# Without a name, the next steps would take every place.
if [[ ${#good[@]} -gt 0 ]]; then
  .venv/bin/python pipeline/align_all.py "${good[@]}" > tmp/align.log || status=1
  # merge.py names each place whose strips did not line up.
  .venv/bin/python pipeline/merge.py "${good[@]}" > tmp/merge.log || status=1
  cat tmp/merge.log
  .venv/bin/python pipeline/web_sizes.py || status=1
fi
if [[ -n $unread ]]; then
  echo "Some pictures did not arrive, so not built: ${unread//$'\n'/ }. tmp/fetch-<place>.log says why." >&2
  status=1
fi
exit "$status"
