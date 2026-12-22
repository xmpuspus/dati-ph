"""Read the USGS frame records and keep what the game needs.

Also prints a map of the ground that the frames cover. The input is the same raw
search result that photo_index.py reads. Run this only to look for new frames,
because data/game/frames.json already holds the result.

Usage: frames.py DECLASS3.json
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GAME = ROOT / "data" / "game"


def load(path):
    rows = {}
    for r in json.loads(Path(path).read_text())["declassiii"]:
        m = {f["fieldName"]: f["value"] for f in r["metadata"]}
        rows[r["entityId"]] = {
            "date": m["Acquisition Date"].replace("/", "-"),
            "corners": [[float(m[f"{c} Corner Long dec"]), float(m[f"{c} Corner Lat dec"])] for c in ("NW", "NE", "SE", "SW")],
            "preview": r["browse"][0]["browsePath"],
            "thumb": r["browse"][0]["thumbnailPath"],
        }
    return rows


def at(corners, u, v):
    """Return lon, lat at the share u across and v down the frame."""
    nw, ne, se, sw = corners
    return tuple((1 - v) * ((1 - u) * nw[k] + u * ne[k]) + v * ((1 - u) * sw[k] + u * se[k]) for k in (0, 1))


def locate(corners, lon, lat):
    """Invert at(): the u, v of a ground point, by Newton steps."""
    u, v = 0.5, 0.5
    for _ in range(12):
        x, y = at(corners, u, v)
        xu, yu = at(corners, u + 1e-4, v)
        xv, yv = at(corners, u, v + 1e-4)
        a, b, c, d = (xu - x) / 1e-4, (xv - x) / 1e-4, (yu - y) / 1e-4, (yv - y) / 1e-4
        det = a * d - b * c
        if abs(det) < 1e-9:
            return -1.0, -1.0
        u += (d * (lon - x) - b * (lat - y)) / det
        v += (a * (lat - y) - c * (lon - x)) / det
    x, y = at(corners, u, v)
    if abs(x - lon) + abs(y - lat) > 1e-3:
        return -1.0, -1.0
    return u, v


def main():
    rows = load(sys.argv[1])
    GAME.mkdir(parents=True, exist_ok=True)
    (GAME / "frames.json").write_text(json.dumps(rows, indent=1) + "\n")
    cells = set()
    for f in rows.values():
        for i in range(40):
            for j in range(8):
                x, y = at(f["corners"], (i + 0.5) / 40, (j + 0.5) / 8)
                cells.add((int((x - 117) * 4), int((y - 4.5) * 4)))
    for j in range(67, -1, -1):
        print(f"{4.5 + j / 4:6.2f} " + "".join("#" if (i, j) in cells else "." for i in range(40)))


if __name__ == "__main__":
    main()
