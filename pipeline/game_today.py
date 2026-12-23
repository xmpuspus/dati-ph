"""Fetch today's view of every game scene, and copy the game files into the site.

Every check comes first, so a failed run leaves the site as it is. The map shows the game
photos too. When picks.tsv drops a photo or gives its number to another one, the map and the
game no longer agree, and the run stops. --new-picks says that the change is wanted: the run
takes the old photos off the map. pipeline/atlas/publish.py puts the new ones on it.

Usage: game_today.py [--new-picks] [scene ...]
"""

import concurrent.futures
import json
import sys

import fetch_open as fo
import numpy as np
from PIL import Image

sys.path.insert(0, str(fo.ROOT / "pipeline" / "game"))
import check

RAW = fo.ROOT / "data" / "game"
SITE = fo.ROOT / "app" / "public" / "game"
MAP = fo.ROOT / "app" / "public" / "atlas" / "index.json"
PERIOD = {"id": "now", "source": "sentinel", "from": "2025-01-01", "to": "2026-12-20", "enough": 0.95, "tries": 12}
DARK_LAND = 90
MADE = {}  # the new files by path; main() puts them on the site in one step
# The kinds of the values that this script reads from data/game/scenes.json and from the list of the map.
AT = {"lon": fo.NUMBER, "lat": fo.NUMBER}
SCENE = {**AT, "date": str, "source_photo": str, "offset_m": (*fo.NUMBER, type(None)), "blocks": int}
ENTRY = {**AT, "photo": str, "game": (str, type(None))}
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
    info = {"date": row["date"], "satellite": row["satellite"]}
    MADE[out] = fo.webp(lift(Image.open(fo.OUT / place["id"] / "now.png")), 74)
    MADE[note] = (json.dumps({**info, **spot}) + "\n").encode()
    return info


def stale_map(entries, scenes):
    """List the map entries whose game scene is gone, or is now another photo or another place."""
    out = []
    for e in entries:
        scene = scenes.get(e.get("game"), {})
        if "game" in e and [e[k] for k in ("photo", "lon", "lat")] != [scene.get(k) for k in ("photo", "lon", "lat")]:
            out.append(e["id"])
    return out


def problem(scenes, wrong):
    """Return why the game must not reach the site yet, or None. wrong lists the map entries that do not fit it."""
    if bad := [s["id"] for s in scenes if not check.passes(s)]:
        return f"these photos failed their position check: {' '.join(bad)}"
    if gone := [s["id"] for s in scenes if not fo.size_of(RAW / "scenes" / f"{s['id']}.webp")]:
        return f"data/game/scenes has no sound photo for {' '.join(gone)}. Run pipeline/game/render.py first."
    if wrong and "--new-picks" not in sys.argv:
        return f"the map shows another photo for {' '.join(wrong)}. If you changed the picks, run this with --new-picks."
    return None


def main():
    scenes = list(fo.read_rows(RAW / "scenes.json", list, SCENE).values())
    entries = list(fo.read_rows(MAP, list, ENTRY, []).values())
    shown = [{new: s[old] for old, new in KEEP.items() if s.get(old) is not None} for s in scenes]
    wrong = stale_map(entries, {s["id"]: s for s in shown})
    if why := problem(scenes, wrong):
        sys.exit(f"{why}\nNothing was written.")
    fo.CONFIG.update(width=1200, height=900)
    want = set(sys.argv[1:]) - {"--new-picks"}
    todo = [s for s in scenes if not want or s["id"] in want]
    with concurrent.futures.ThreadPoolExecutor(10) as pool:
        found = dict(zip((s["id"] for s in todo), pool.map(today, todo), strict=True))
    now = {s["id"]: found[s["id"]] if s["id"] in found else known(s) for s in scenes}
    rows = [{**row, "today": now[row["id"]]} for row in shown]
    for s in scenes:
        MADE[SITE / "scenes" / f"{s['id']}.webp"] = (RAW / "scenes" / f"{s['id']}.webp").read_bytes()
    MADE[SITE / "scenes.json"] = fo.json_line(rows)
    if entries:
        # The map shows these pictures too, so it gets their dates and loses the old photos in the same step.
        kept = [e for e in entries if e["id"] not in wrong]
        MADE[MAP] = fo.json_line([{**e, "today": now[e["game"]] or e.get("today")} if "game" in e else e for e in kept])
    fo.swap_in(MADE)
    print(len(rows), "scenes,", sum(bool(r["today"]) for r in rows), "with a recent picture")
    print("Now run pipeline/atlas/publish.py for the map, and then pipeline/web_sizes.py for the small copies and previews.")


if __name__ == "__main__":
    main()
