"""Fetch today's view of every game scene, and copy the game files into the site.

Usage: game_today.py [scene ...]
"""

import concurrent.futures
import json
import shutil
import sys

import fetch_open as fo
import numpy as np
from PIL import Image

sys.path.insert(0, str(fo.ROOT / "pipeline" / "game"))
import check

RAW = fo.ROOT / "data" / "game"
SITE = fo.ROOT / "app" / "public" / "game"
PERIOD = {"id": "now", "source": "sentinel", "from": "2025-01-01", "to": "2026-12-20", "enough": 0.95, "tries": 12}
DARK_LAND = 90
KEEP = {
    "id": "id",
    "lon": "lon",
    "lat": "lat",
    "date": "date",
    "island_group": "group",
    "province": "province",
    "town": "town",
    "place": "label",
    "hint": "hint",
    "difficulty": "difficulty",
    "source_photo": "photo",
    "error_m": "error_m",
    "source": "source",
}


def known(scene):
    """Return the saved note for this spot, or None.

    A change to the picks renumbers the scenes, so the id alone does not prove the place.
    """
    note = RAW / "today" / f"{scene['id']}.json"
    saved = json.loads(note.read_text()) if note.exists() else {}
    if (saved.get("lon"), saved.get("lat")) != (scene["lon"], scene["lat"]):
        return None
    return {k: saved[k] for k in ("date", "satellite")}


def lift(picture):
    """Lighten a picture whose land is dark. Dark sea alone does not count, so it uses the brighter part."""
    land = float(np.percentile(np.asarray(picture.convert("L")), 85))
    if land >= DARK_LAND:
        return picture
    gamma = max(0.6, np.log(110 / 255) / np.log(max(land, 1) / 255))
    return picture.point([round(255 * (v / 255) ** gamma) for v in range(256)] * len(picture.getbands()))


def today(scene):
    """Return the date and satellite of the clearest recent picture, or None."""
    out = SITE / "today" / f"{scene['id']}.webp"
    note = RAW / "today" / f"{scene['id']}.json"
    spot = {"lon": scene["lon"], "lat": scene["lat"]}
    if out.exists() and (info := known(scene)):
        return info
    place = {"id": f"game-{scene['id']}", **spot}
    row = fo.build(place, PERIOD, None)
    if "error" in row or row["clear_share"] < 0.8:
        return None
    lift(Image.open(fo.OUT / place["id"] / "now.png")).save(out, quality=74, method=6)
    info = {"date": row["date"], "satellite": row["satellite"]}
    note.write_text(json.dumps({**info, **spot}) + "\n")
    return info


def stale_map(entries, scenes):
    """List the map entries whose game scene is now another photo or another place."""
    out = []
    for e in entries:
        scene = scenes.get(e.get("game"))
        if scene and (e["photo"], e["lon"], e["lat"]) != (scene["photo"], scene["lon"], scene["lat"]):
            out.append(e["id"])
    return out


def main():
    scenes = json.loads((RAW / "scenes.json").read_text())
    if bad := [s["id"] for s in scenes if not check.passes(s)]:
        sys.exit(f"these photos failed their position check: {' '.join(bad)}")
    fo.CONFIG.update(width=1200, height=900)
    for d in (SITE / "today", SITE / "scenes", RAW / "today"):
        d.mkdir(parents=True, exist_ok=True)
    want = set(sys.argv[1:])
    todo = [s for s in scenes if not want or s["id"] in want]
    with concurrent.futures.ThreadPoolExecutor(10) as pool:
        found = dict(zip((s["id"] for s in todo), pool.map(today, todo), strict=True))
    rows = []
    for s in scenes:
        shutil.copy(RAW / "scenes" / f"{s['id']}.webp", SITE / "scenes" / f"{s['id']}.webp")
        now = found[s["id"]] if s["id"] in found else known(s)
        rows.append({**{new: s[old] for old, new in KEEP.items() if s.get(old) is not None}, "today": now})
    (SITE / "scenes.json").write_text(json.dumps(rows, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(len(rows), "scenes,", sum(bool(r["today"]) for r in rows), "with a recent picture")
    atlas = fo.ROOT / "app" / "public" / "atlas" / "index.json"
    if atlas.exists() and (wrong := stale_map(json.loads(atlas.read_text()), {r["id"]: r for r in rows})):
        sys.exit(f"the map names another photo for {' '.join(wrong)}. Run pipeline/atlas/publish.py.")


if __name__ == "__main__":
    main()
