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


def nearest_town(towns, lon, lat):
    """Return the town closest to a point, with the direction from the town to the point."""

    def away(t):
        return math.hypot((lon - t[4]) * math.cos(math.radians(lat)), lat - t[3])

    best = min(towns, key=away)
    province = best[1] or min((t for t in towns if t[1]), key=away)[1]
    angle = math.degrees(math.atan2((lon - best[4]) * math.cos(math.radians(lat)), lat - best[3]))
    ways = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
    return best[0], province, ways[round(angle / 45) % 8]


def state(cid):
    path = WORK / "state" / f"{cid}.json"
    return json.loads(path.read_text()) if path.exists() else {"tried": [], "reasons": []}


def save_state(cid, row):
    path = WORK / "state" / f"{cid}.json"
    path.with_suffix(".part").write_text(json.dumps(row) + "\n")
    path.with_suffix(".part").rename(path)


def game_scenes():
    return json.loads((GAME_SITE / "scenes.json").read_text())
