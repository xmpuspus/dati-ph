"""Measure how far each old photo sits from Landsat at its stated coordinates.

The photo is cut into nine blocks of about 4 by 3 km. Each block is searched in the
wide Landsat picture of the spot, up to 2.4 km each way. A block is clear when its
best position beats every other position by a set step. A scene passes when three
or more clear blocks agree with each other and the offset is 100 m or less.

A fit cannot grade itself: its own matches are filtered until they agree, so chance
matches also report a small error. These blocks are searched again from the stated
coordinates alone.

Usage: check.py    (stores offset_m and blocks in data/game/scenes.json)
"""

import concurrent.futures as cf
import json
import re
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import fetch_open
import register

GAME = register.ROOT / "data" / "game"
REACH = 120  # pixels of 20 m
MIN_BLOCKS = 3
MAX_OFFSET_M = 100
AGREE_M = 100  # a clear block agrees when it is this close to the median of the clear blocks


def ordered():
    """Return the picks by their number.

    The site stores the number of the photo of each day, so a number must never move to
    another photo. A new pick takes a number that no photo had before.
    """
    keys = ("id", "spot", "island_group", "province", "town", "place", "hint", "difficulty")
    lines = (HERE / "picks.tsv").read_text().splitlines()
    picks = [dict(zip(keys, line.split("|"), strict=True)) for line in lines]
    numbers = [p["id"] for p in picks]
    for number in numbers:
        if not re.fullmatch(r"g\d{3}", number) or numbers.count(number) > 1:
            sys.exit(f'picks.tsv: "{number}" is not a number of one photo, such as g061')
    return sorted(picks, key=lambda p: p["id"])


def map_photos():
    """Return the photos that game_from_map.py takes from the map, by number. The map has checked their position."""
    needs = {"place": str, "label": str, "hint": str, "difficulty": int}
    return fetch_open.read_rows(GAME / "from_map.json", list, needs, [])


def half(a):
    return cv2.resize(a, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA).astype("f4")


def search(old, big, x0, y0):
    """Return peak, margin and offset in metres for each block of the half size photo."""
    out = []
    for cy in (75, 225, 375):
        for cx in (100, 300, 500):
            block = old[cy - 75 : cy + 75, cx - 100 : cx + 100]
            left, top = x0 + cx - 100 - REACH, y0 + cy - 75 - REACH
            l2, t2 = max(0, left), max(0, top)
            area = big[t2 : max(0, top + 150 + 2 * REACH), l2 : max(0, left + 200 + 2 * REACH)]
            if area.shape[0] <= 150 or area.shape[1] <= 200 or block.std() < 0.2:
                continue
            s = cv2.matchTemplate(area, block, cv2.TM_CCOEFF_NORMED)
            _, peak, _, (mx, my) = cv2.minMaxLoc(s)
            rest = s.copy()
            rest[max(0, my - 8) : my + 9, max(0, mx - 8) : mx + 9] = -1
            out.append((peak, peak - rest.max(), (l2 + mx - left - REACH) * 20, (t2 + my - top - REACH) * 20))
    return out


def passes(got):
    return got["blocks"] >= MIN_BLOCKS and got["offset_m"] is not None and got["offset_m"] <= MAX_OFFSET_M


def measure(photo, spot, lon, lat):
    """Compare a 1200 by 900 photo, stated to be centred on lon, lat, with the spot's Landsat.

    dx_m and dy_m point from the stated centre to the measured one, east and south.
    """
    t, _, _ = fetch_open.grid(spot)
    x, y = register.transform("EPSG:4326", fetch_open.CONFIG["crs"], [lon], [lat])
    x0, y0 = round((x[0] - t.c) / 20) - 300, round((t.f - y[0]) / 20) - 225
    best = {"blocks": 0, "offset_m": None, "dx_m": None, "dy_m": None}
    for period in ("1990", "2001"):
        path = fetch_open.OUT / spot["id"] / f"{period}.png"
        if not path.exists():
            continue
        big = np.asarray(Image.open(path).convert("L"))
        for blur in (0, 2.5):  # soft photos match better against a soft reference
            old, ref = half(photo), half(big)
            if blur:
                old, ref = (cv2.GaussianBlur(a, (0, 0), blur) for a in (old, ref))
            rows = search(register.flatten(old, 25), register.flatten(ref, 25), x0, y0)
            clear = np.array([r[2:] for r in rows if r[1] > 0.06 and r[0] > 0.25], "f8")
            if not len(clear):
                continue
            dx, dy = np.median(clear, axis=0)
            agree = int((np.hypot(clear[:, 0] - dx, clear[:, 1] - dy) <= AGREE_M).sum())
            got = {"blocks": agree, "offset_m": round(float(np.hypot(dx, dy))), "dx_m": float(dx), "dy_m": float(dy)}
            if best["offset_m"] is None or (passes(got), agree) > (passes(best), best["blocks"]):
                best = got
    return best


def one(item):
    scene, pick, spot = item
    path = GAME / "scenes" / f"{scene['id']}.webp"
    photo = np.asarray(Image.open(path).convert("L"))
    return measure(photo, {"id": pick["spot"], **spot}, scene["lon"], scene["lat"])


def main():
    fetch_open.OUT = GAME / "open"
    path = GAME / "scenes.json"
    scenes = json.loads(path.read_text())
    cands = json.loads((GAME / "candidates.json").read_text())
    added = map_photos()
    own = [s for s in scenes if s["id"] not in added]
    items = [(s, p, {k: cands[p["spot"]][k] for k in ("lon", "lat")}) for s, p in zip(own, ordered(), strict=True)]
    with cf.ThreadPoolExecutor(6) as pool:
        found = list(pool.map(one, items))
    failed = []
    for (scene, pick, _), got in zip(items, found, strict=True):
        scene["offset_m"], scene["blocks"] = got["offset_m"], got["blocks"]
        if not passes(got):
            failed.append(f"{scene['id']} {pick['spot']} blocks={got['blocks']} offset={got['offset_m']}")
    path.write_text(json.dumps(scenes, indent=1, ensure_ascii=False) + "\n")
    print(len(own) - len(failed), "of", len(own), "scenes pass")
    for line in failed:
        print("FAIL", line)
    return 1 if failed else 0


if __name__ == "__main__":
    fetch_open.OUT = GAME / "open"
    sys.exit(main())
