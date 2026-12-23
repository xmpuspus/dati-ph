#!/bin/bash
# Checks that a new copy of the repository can publish the map again.
# It copies only the files that git knows or would add, and then asks publish.py what it lacks.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
copy="$(mktemp -d)"
trap 'rm -rf "$copy"' EXIT
cd "$root"
git ls-files -co --exclude-standard -- pipeline data app/public pyproject.toml |
  while IFS= read -r f; do [ -f "$f" ] && printf '%s\n' "$f"; done |
  rsync -a --files-from=- ./ "$copy/"
cd "$copy"
"$root/.venv/bin/python" pipeline/atlas/publish.py --check
