"""Paths, names and window math that the atlas steps share."""

import json
import math
import re
import sys
import unicodedata
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
for folder in (ROOT / "pipeline", ROOT / "pipeline" / "game"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

from fetch_open import NUMBER, damaged, fits, read_json, read_rows
from rasterio.warp import transform

AT = {"lon": NUMBER, "lat": NUMBER}
FIT = {"photo": str, "date": str, **AT, "offset_m": NUMBER, "blocks": int}  # a fit, as the list of the site calls its facts
MAYBE_DICT = (dict, type(None))
WORK = ROOT / "tmp" / "atlas"
DATA = ROOT / "data" / "atlas"
SITE = ROOT / "app" / "public" / "atlas"
GAME_SITE = ROOT / "app" / "public" / "game"
CRS = "EPSG:32651"
WIDTH_M, HEIGHT_M = 12000, 9000
MAX_OVERLAP = 0.6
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
    """Return name, province, kind, lat, lon for every place in the town table.

    A "town" has the position of its centre, and an "area" only that of the middle of its land.
    """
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
    km = max(1, round(away(best) / 1000))
    return f"{km} km {ways[round(angle / 45) % 8]} of {row[0]}", row[1] or nearest_province(spots, centre)


def nearest_province(spots, centre):
    return min((s for s in spots if s[0][1]), key=lambda s: math.dist(s[1], centre))[0][1]


def also(spots, centre, own):
    """List the other towns that the window shows, at least 500 m from its edge."""
    found = {(r[0], r[1]) for r, at in spots if r[2] == "town" and inside(centre, at, 500) and r[0] != own}
    return [{"name": n, "province": p} for n, p in sorted(found)]


def drawn():
    """Return what the pictures of each published place were made from."""
    return read_rows(DATA / "drawn.json", dict, {"place": str, "frame": str, **AT}, {})


def drawn_file(rows):
    """Return the text of drawn.json."""
    return (json.dumps(rows, indent=0, ensure_ascii=False) + "\n").encode()


def candidates_file(rows):
    """Return the text of candidates.json, with one line for each place."""
    return ("{\n" + ",\n".join(f"{json.dumps(cid)}: {json.dumps(rows[cid])}" for cid in sorted(rows)) + "\n}\n").encode()


def on_site(missing=None):
    """Return the list of places on the site, by id."""
    needs = {"name": str, "province": str, "also": list, **FIT, "today": MAYBE_DICT, "game": (str, type(None))}
    return read_rows(SITE / "index.json", list, needs, missing)


def skipped():
    """Return the photos that a person took out, by place."""
    return read_rows(DATA / "skip.json", dict, {"frame": str, "why": str}, {})


def notes():
    """Return what a person said about the pairs without a clear match. "now" is the fingerprint of the recent picture."""
    return read_rows(DATA / "seen.json", dict, {"frame": str, "now": str, "why": str, **AT}, {})


def graded():
    """Return what a checker kept of each place: its photo, its longitude and its latitude.

    A fourth value marks the recent picture that the checker saw. The first grades do not have it.
    """
    path = DATA / "graded.json"
    rows = read_json(path, dict)
    for cid, row in rows.items():
        sound = isinstance(row, list) and len(row) in (3, 4)
        named = dict(zip(("frame", "lon", "lat", "now"), row, strict=False)) if sound else {}
        if not fits({"now": "", **named}, {"frame": str, **AT, "now": str}):
            damaged(path, cid)
    return rows


def checked_scenes():
    """Return the game scenes as pipeline/game wrote them, by id."""
    needs = {"place": str, "province": str, "town": str, "offset_m": NUMBER, "blocks": int}
    return read_rows(ROOT / "data" / "game" / "scenes.json", list, needs)


@lru_cache(maxsize=1)
def published():
    """Return the fit of each published place, for a copy that lacks tmp/atlas.

    The list of the site holds the facts, and data/atlas/candidates.json holds what the list lacks.
    """
    index, listed = on_site([]), read_rows(DATA / "candidates.json", dict, AT, {})
    out = {}
    for pid, mark in drawn().items():
        if pid in index and mark["place"] in listed:
            row, more = index[pid], listed[mark["place"]]
            fit = {"frame": row["photo"], **{k: row[k] for k in FIT if k != "photo"}}
            out[mark["place"]] = {"accepted": fit, "today": row["today"], "candidate": more}
            if "now_period" in more:
                out[mark["place"]]["now_period"] = more["now_period"]
    return out


def read_state(path):
    """Read the fit of one place from tmp/atlas."""
    row = read_json(path, dict)
    fit = {"frame" if k == "photo" else k: kind for k, kind in FIT.items()}
    sound = fits(row, {"tried": list, "reasons": list, "today": MAYBE_DICT})
    if not sound or ("accepted" in row and not fits(row["accepted"], fit)):
        damaged(path, path.stem)
    return row


def state(cid):
    """Return the fit of a place from tmp/atlas, or else from the tracked files."""
    path = WORK / "state" / f"{cid}.json"
    return read_state(path) if path.exists() else {"tried": [], "reasons": [], **published().get(cid, {})}


def states():
    """Return the fit of every place by its id, as state() does for one."""
    rows = {cid: {"tried": [], "reasons": [], **row} for cid, row in published().items()}
    rows |= {p.stem: read_state(p) for p in (WORK / "state").glob("*.json")}
    return dict(sorted(rows.items()))


def candidates():
    """Return the list of candidates. The published places are in it even when tmp/atlas lacks them.

    The tracked file names no strips, so build.py does not try such a place again.
    """
    rows = {cid: {k: row["candidate"][k] for k in ("lon", "lat")} for cid, row in published().items()}
    return {cid: {**at, "frames": [], "score": 0} for cid, at in rows.items()} | read_json(WORK / "candidates.json", dict, {})


def save_state(cid, row):
    path = WORK / "state" / f"{cid}.json"
    path.with_suffix(".part").write_text(json.dumps(row) + "\n")
    path.with_suffix(".part").rename(path)


def game_scenes():
    needs = {"date": str, "photo": str, "today": MAYBE_DICT, **AT}
    return list(read_rows(GAME_SITE / "scenes.json", list, needs).values())
