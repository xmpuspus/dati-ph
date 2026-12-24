"""Download the spy photo previews that the places use. No login is needed.

pipeline/frames.json lists the photos of each place. data/game/frames.json holds the date, the
rough corners and the preview address of every photo.

Usage: get_spy.py
"""

import concurrent.futures
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPY = ROOT / "data" / "spy"
HOST = "https://ims.cr.usgs.gov/"


def get(item):
    frame, info = item
    path = SPY / f"{frame}.jpg"
    if path.exists():
        return f"{frame} is here"
    if not info["preview"].startswith(HOST):
        raise ValueError(f"unexpected address for {frame}")
    req = urllib.request.Request(info["preview"], headers={"User-Agent": "dati-ph/0.1"})
    with urllib.request.urlopen(req, timeout=90) as r:
        data = r.read()
    if data[:2] != b"\xff\xd8":
        raise ValueError(f"{frame} is not a JPEG")
    SPY.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return f"{frame} {len(data) // 1000} kB"


def main():
    wanted = {f for v in json.loads((ROOT / "pipeline" / "frames.json").read_text())["places"].values() for f in v}
    known = json.loads((ROOT / "data" / "game" / "frames.json").read_text())
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for line in pool.map(get, sorted((f, known[f]) for f in wanted)):
            print(line)


if __name__ == "__main__":
    main()
