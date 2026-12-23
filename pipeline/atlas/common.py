"""Paths, names and window math that the atlas steps share."""

import json
import math
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
for folder in (ROOT / "pipeline", ROOT / "pipeline" / "game"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

from rasterio.warp import transform

WORK = ROOT / "tmp" / "atlas"
DATA = ROOT / "data" / "atlas"
SITE = ROOT / "app" / "public" / "atlas"
GAME_SITE = ROOT / "app" / "public" / "game"
CRS = "EPSG:32651"
WIDTH_M, HEIGHT_M = 12000, 9000
MAX_OVERLAP = 0.4
VISAYAS = {
    "Aklan", "Antique", "Biliran", "Bohol", "Capiz", "Cebu", "Eastern Samar", "Guimaras", "Iloilo", "Leyte",
    "Negros Occidental", "Negros Oriental", "Northern Samar", "Samar", "Siquijor", "Southern Leyte",
}  # fmt: skip
MINDANAO = ("Agusan", "Basilan", "Bukidnon", "Camiguin", "Cotabato", "Davao", "Dinagat", "Lanao", "Maguindanao",
            "Misamis", "Sarangani", "South Cotabato", "Sultan Kudarat", "Sulu", "Surigao", "Tawi", "Zamboanga")  # fmt: skip


def metres(lon, lat):
    x, y = transform("EPSG:4326", CRS, [lon], [lat])
    return x[0], y[0]


def overlap(a, b):
    """Share of one window that another covers, from their centres in metres."""
    wide = max(0, WIDTH_M - abs(a[0] - b[0]))
    high = max(0, HEIGHT_M - abs(a[1] - b[1]))
    return wide * high / (WIDTH_M * HEIGHT_M)


def crowded(centre, taken):
    return any(overlap(centre, other) > MAX_OVERLAP for other in taken)


def slug(text):
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain.replace("'", "")).strip("-")


def group(province):
    if province in VISAYAS:
        return "Visayas"
    return "Mindanao" if province.startswith(MINDANAO) else "Luzon"


def places():
    """Return name, province, kind, lat, lon for every place in the town table."""
    rows = json.loads((ROOT / "data" / "places.json").read_text())["places"]
    return [(n, "Metro Manila" if p.endswith("Manila District") else p, k, lat, lon) for n, p, k, lat, lon in rows]


def inside(centre, point, edge=0):
    """Tell whether a point lies in the window around centre, at least edge metres from its side."""
    return abs(point[0] - centre[0]) <= WIDTH_M / 2 - edge and abs(point[1] - centre[1]) <= HEIGHT_M / 2 - edge


def placed(rows):
    """Add to each row of places() its position in metres."""
    xs, ys = transform("EPSG:4326", CRS, [r[4] for r in rows], [r[3] for r in rows])
    return list(zip(rows, zip(xs, ys, strict=True), strict=True))


def label(spots, centre):
    """Name a window from placed() rows: a town inside it, else a landmark inside it, else the way from a town."""

    def away(spot):
        return math.dist(spot[1], centre)

    for kind in ("town", "landmark"):
        within = [s for s in spots if s[0][2] == kind and inside(centre, s[1])]
        if within:
            row, _ = min(within, key=away)
            return row[0], row[1] or nearest_province(spots, centre)
    best = min((s for s in spots if s[0][2] == "town"), key=away)
    row, at = best
    angle = math.degrees(math.atan2(centre[0] - at[0], centre[1] - at[1]))
    ways = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
    km = 5 * max(1, round(away(best) / 5000))
    return f"{km} km {ways[round(angle / 45) % 8]} of {row[0]}", row[1] or nearest_province(spots, centre)


def nearest_province(spots, centre):
    return min((s for s in spots if s[0][1]), key=lambda s: math.dist(s[1], centre))[0][1]


def also(spots, centre, own):
    """List the other towns that the window shows, at least 500 m from its edge."""
    found = {(r[0], r[1]) for r, at in spots if r[2] == "town" and inside(centre, at, 500) and r[0] != own}
    return [{"name": n, "province": p} for n, p in sorted(found)]


def state(cid):
    path = WORK / "state" / f"{cid}.json"
    return json.loads(path.read_text()) if path.exists() else {"tried": [], "reasons": []}


def save_state(cid, row):
    path = WORK / "state" / f"{cid}.json"
    path.with_suffix(".part").write_text(json.dumps(row) + "\n")
    path.with_suffix(".part").rename(path)


def game_scenes():
    return json.loads((GAME_SITE / "scenes.json").read_text())
