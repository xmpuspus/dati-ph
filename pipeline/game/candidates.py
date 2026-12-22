"""Pick, for each named spot, the frames that show it with the least cloud.

The thumbnails are about 1.6 km per pixel, so the score only drops the bad cases.
"""

import concurrent.futures as cf
import json
import shutil
import urllib.request
from pathlib import Path

import numpy as np
from frames import GAME, at, locate
from PIL import Image

OLD = Path("/tmp/sat-1222/thumbs")
THUMBS = GAME / "thumbs"
HERE = Path(__file__).resolve().parent
CUT = HERE.parents[1] / "tmp" / "game" / "cut"


def thumb(item):
    frame, row = item
    path = THUMBS / f"{frame}.jpg"
    if not path.exists():
        old = OLD / f"{frame}.jpg"
        if old.exists():
            shutil.copy(old, path)
        else:
            req = urllib.request.Request(row["thumb"], headers={"User-Agent": "dati-ph/0.1"})
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    path.write_bytes(r.read())
            except OSError:
                return frame, None
    a = np.asarray(Image.open(path).convert("L"), "f4")
    return frame, a[: int(a.shape[0] * 0.96)]


def score(a, u, v):
    """Score the thumbnail window around u, v: lower is better."""
    h, w = a.shape
    x, y = int(u * w), int(v * h)
    win = a[max(0, y - 3) : y + 4, max(0, x - 4) : x + 5]
    cloud = float((win > 185).mean())
    black = float((win < 12).mean())
    flat = max(0.0, 18 - float(win.std())) / 18
    return 2 * cloud + black + 0.5 * flat


def apart(a, b):
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def mindanao(rows, small, named, limit=60):
    """Add clear-looking spots along the Mindanao frames, away from the named ones.

    The named spots give too few Mindanao scenes, because of cloud.
    """
    found = []
    for frame, row in rows.items():
        lons = [c[0] for c in row["corners"]]
        if small.get(frame) is None or max(lons) - min(lons) > 4:
            continue
        for u in (0.15, 0.3, 0.45, 0.6, 0.75, 0.85):
            lon, lat = at(row["corners"], u, 0.5)
            if lat < 9.5 and lon > 121.8:
                found.append((round(score(small[frame], u, 0.5), 3), frame, round(lon, 3), round(lat, 3)))
    taken = [(c["lon"], c["lat"]) for n, c in named.items() if (CUT / f"{n}.png").exists()]
    out = {}
    for s, frame, lon, lat in sorted(found):
        if len(out) >= limit or s > 0.9:
            break
        if all(apart((lon, lat), t) > 0.13 for t in taken):
            taken.append((lon, lat))
            out[f"south{len(out) + 1:02d}"] = {"lon": lon, "lat": lat, "frames": [[s, frame]]}
    return out


def main():
    rows = json.loads((GAME / "frames.json").read_text())
    THUMBS.mkdir(parents=True, exist_ok=True)
    with cf.ThreadPoolExecutor(4) as pool:
        small = dict(pool.map(thumb, rows.items()))
    out, none = {}, []
    for line in (HERE / "spots.txt").read_text().split():
        name, lon, lat = line.split("|")
        found = []
        for frame, row in rows.items():
            u, v = locate(row["corners"], float(lon), float(lat))
            if 0.05 < u < 0.95 and 0.12 < v < 0.88 and small.get(frame) is not None:
                middle = abs(v - 0.5)
                found.append((round(score(small[frame], u, v) + 0.6 * middle, 3), frame))
        if found:
            out[name] = {"lon": float(lon), "lat": float(lat), "frames": sorted(found)[:6]}
        else:
            none.append(name)
    extra = mindanao(rows, small, out)
    out.update(extra)
    print(len(extra), "extra Mindanao spots from the frames")
    (GAME / "candidates.json").write_text(json.dumps(out, indent=1) + "\n")
    good = [n for n, c in out.items() if c["frames"][0][0] < 0.7]
    print(len(out), "covered,", len(good), "with a clear-looking frame")
    print("not covered:", " ".join(none))
    print("cloudy:", " ".join(n for n in out if n not in good))
    print("frames without thumbnail:", sum(v is None for v in small.values()))


if __name__ == "__main__":
    main()
