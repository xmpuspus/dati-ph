"""Align every frame in frames.json, a few at a time.

Usage: align_all.py [place ...]
"""

import concurrent.futures
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def one(job):
    done = subprocess.run([sys.executable, HERE / "register.py", *job], capture_output=True, text=True, check=False)
    line = done.stdout.strip().splitlines()[-1:] or [done.stderr.strip()[-200:]]
    return line[0]


def main():
    want = set(sys.argv[1:])
    places = json.loads((HERE / "frames.json").read_text())["places"]
    jobs = [(p, f) for p, frames in places.items() if not want or p in want for f in frames]
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        for line in pool.map(one, jobs):
            print(line, flush=True)


if __name__ == "__main__":
    main()
