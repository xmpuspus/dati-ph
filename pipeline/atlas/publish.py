"""Fetch the recent picture of each accepted place, and write the atlas for the site.

Writes app/public/atlas/<id>/then.webp and now.webp, app/public/atlas/index.json,
data/atlas/refusals.json and the contact sheets of the new places.

Usage: publish.py
"""

import concurrent.futures as cf
import io
import json
import math
import shutil
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import common
import fetch_open as fo
import numpy as np
import rasterio
import screen
import tone
from common import DATA, SITE, WORK
from game_today import PERIOD, lift
from PIL import Image, ImageDraw

MIN_CLEAR = 0.85
BUDGET = 112_000_000
CANDIDATES = {}


UNREAD = set()  # places with a day that could not be read
real_clear_share = fo.clear_share


def clear_share(items, place, *args, **kwargs):
    """Remember a failed read, so that it is never taken for a cloudy day."""
    try:
        return real_clear_share(items, place, *args, **kwargs)
    except rasterio.errors.RasterioError:
        UNREAD.add(place["id"])
        raise


fo.clear_share = clear_share


def recent(job):
    """Fetch today's view of an accepted place, or refuse the place.

    The recent picture depends on the ground alone, so another strip cannot help.
    A search over many more days comes before a refusal.
    """
    cid, row = job
    got = row["accepted"]
    place = {"id": cid, "lon": got["lon"], "lat": got["lat"]}
    UNREAD.discard(cid)
    for tries in (PERIOD["tries"], 40):
        try:
            note = fo.build(place, {**PERIOD, "tries": tries}, None)
        except Exception as e:  # noqa: BLE001 -- the next run tries again
            return cid, f"not read: {type(e).__name__}"
        if "error" not in note and note["clear_share"] >= MIN_CLEAR:
            row["today"] = {"date": note["date"], "satellite": note["satellite"]}
            common.save_state(cid, row)
            return cid, "today"
    if cid in UNREAD or note.get("error", "").startswith("could not read"):
        return cid, "some days were not read, so the next run tries again"
    row["reasons"].append("recent picture not clear")
    row["closed"] = True
    del row["accepted"]
    common.save_state(cid, row)
    return cid, "no clear recent picture"


def unfit(cid, row, skip):
    """Return why a place must not be shown, measured on its cut."""
    if cid in skip:
        return skip[cid]
    got = row["accepted"]
    cut = np.asarray(Image.open(WORK / "cut" / f"{cid}.png"))
    ref = reference(cid, got)
    if screen.cloud_share(cut, ref) > screen.MAX_CLOUD:
        return "cloud"
    out = np.asarray(tone.tone(cut, ref), "f4")
    ground = tone.ground_mask(cut, ref)
    spread = float(np.percentile(out[ground], 90) - np.percentile(out[ground], 10))
    detail = tone.detail(cut, ref)
    if detail < screen.MIN_DETAIL and spread < screen.MIN_SPREAD:
        return f"too hazy (detail {detail:.2f}, ground grey spread {spread:.0f})"
    return None


def drop_overlaps(shown):
    """Keep the earlier of two places that overlap too much. Parallel workers can accept both.

    Only places that have their recent picture compete, so a loser never leaves a hole.
    """
    centres = [common.metres(s["lon"], s["lat"]) for s in common.game_scenes()]
    kept = []
    for cid, row in sorted(shown, key=lambda kv: (kv[1].get("order", 1e9), kv[0])):
        centre = common.metres(row["accepted"]["lon"], row["accepted"]["lat"])
        if common.crowded(centre, centres):
            row["reasons"].append("overlaps an accepted place")
            row["closed"] = True
            del row["accepted"]
            common.save_state(cid, row)
        else:
            centres.append(centre)
            kept.append((cid, row))
    return kept


def reference(cid, got):
    """Cut the Landsat picture of the same window, which tells land and cloud apart."""
    t, _, _ = fo.grid({"id": cid, "lon": CANDIDATES[cid]["lon"], "lat": CANDIDATES[cid]["lat"]})
    x, y = common.metres(got["lon"], got["lat"])
    x0, y0 = round((x - t.c) / 10 - 600), round((t.f - y) / 10 - 450)
    path = next(p for p in (WORK / "open" / cid / f"{v}.png" for v in ("1990", "2001")) if p.exists())
    return np.asarray(Image.open(path).convert("RGB").crop((x0, y0, x0 + 1200, y0 + 900)))


def webp(img, quality):
    out = io.BytesIO()
    img.save(out, "WEBP", quality=quality, method=4)
    return out.getvalue()


def write_pictures(cid, got, folder, quality):
    folder.mkdir(parents=True, exist_ok=True)
    cut = Image.open(WORK / "cut" / f"{cid}.png")
    now = lift(Image.open(WORK / "open" / cid / "now.png").convert("RGB"))
    (folder / "then.webp").write_bytes(webp(tone.tone(cut, reference(cid, got)), quality))
    (folder / "now.webp").write_bytes(webp(now, quality))


def names(entries, spots):
    """Give each entry its name, a direction or number where two share one, and a slug."""
    ids, used = set(), set()
    for e in entries:
        centre = common.metres(e["lon"], e["lat"])
        town, province = common.label(spots, centre)
        name, n = town, 1
        at = next((a for r, a in spots if r[0] == town and r[1] in (province, "")), None)
        if f"{name}|{province}" in used and at:
            name = f"{town}, {side_of(centre, at)}"
        while f"{name}|{province}" in used:
            n += 1
            name = f"{town}, {n}"
        used.add(f"{name}|{province}")
        base = cid = common.slug(f"{name} {province}")
        while cid in ids:
            n += 1
            cid = f"{base}-{n}"
        ids.add(cid)
        e.update(id=cid, name=name, province=province, also=common.also(spots, centre, town))


def sheet(rows, number):
    """Draw twelve pairs, old beside recent, with the id under each."""
    w, h, label = 300, 225, 16
    page = Image.new("RGB", (w * 4, (h + label) * 6), "white")
    draw = ImageDraw.Draw(page)
    for i, entry in enumerate(rows):
        x, y = (i % 2) * w * 2, (i // 2) * (h + label)
        for k, kind in enumerate(("then", "now")):
            img = Image.open(common.ROOT / "app" / "public" / entry[kind].lstrip("/")).convert("RGB")
            page.paste(img.resize((w - 3, h)), (x + k * w, y))
        draw.text((x + 4, y + h + 2), entry["id"], fill="black")
    path = WORK / "sheets" / f"sheet{number:03d}.jpg"
    for quality in (60, 50, 40, 30):
        page.save(path, quality=quality)
        if path.stat().st_size < 400_000:
            break
    return path


def side_of(centre, at):
    ways = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
    return ways[round(math.degrees(math.atan2(centre[0] - at[0], centre[1] - at[1])) / 45) % 8]


def guard(states):
    """Stop when the fit results are gone, because publishing then would remove every photo."""
    path = DATA / "drawn.json"
    drawn = json.loads(path.read_text()) if path.exists() else {}
    known = {cid for cid, _ in states}
    lost = [v["key"] for v in drawn.values() if v["key"] not in known]
    if lost or (not states and any(SITE.glob("*/then.webp"))):
        sys.exit(f"tmp/atlas/state lacks {len(lost) or 'all'} of the published places. Run build.py first.")
    return drawn


def main():
    states = [(p.stem, json.loads(p.read_text())) for p in sorted((WORK / "state").glob("*.json"))]
    drawn = guard(states)
    for d in (SITE, DATA, WORK / "sheets", WORK / "now", WORK / "removed"):
        d.mkdir(parents=True, exist_ok=True)
    CANDIDATES.update(json.loads((WORK / "candidates.json").read_text()))
    skip = json.loads((DATA / "skip.json").read_text()) if (DATA / "skip.json").exists() else {}
    fo.OUT = WORK / "open"
    accepted = []
    for cid, row in states:
        if not row.get("accepted"):
            continue
        if why := unfit(cid, row, skip):
            row["reasons"].append(why)
            row["closed"] = True
            del row["accepted"]
            common.save_state(cid, row)
        else:
            accepted.append((cid, row))
    fo.CONFIG.update(width=1200, height=900)
    waiting = [(cid, row) for cid, row in accepted if "today" not in row]
    with cf.ThreadPoolExecutor(8) as pool:
        for i, (cid, what) in enumerate(pool.map(recent, waiting), 1):
            print(i, len(waiting), cid, what, flush=True)
    # The fit grid was 1840 by 1380, and fo.grid must return it again for the reference.
    fo.CONFIG.update(width=1840, height=1380)

    shown = drop_overlaps([(cid, row) for cid, row in accepted if "today" in row and "accepted" in row])
    spots = common.placed(common.places())
    game = {s["id"]: s for s in common.game_scenes()}
    entries = [{"key": k, "lon": s["lon"], "lat": s["lat"]} for k, s in game.items()]
    entries += [{"key": cid, "lon": r["accepted"]["lon"], "lat": r["accepted"]["lat"]} for cid, r in shown]
    names(entries, spots)

    state = dict(shown)
    quality = 70
    now_drawn = {}
    for e in entries:
        if e["key"] not in state:
            continue
        got = state[e["key"]]["accepted"]
        mark = {"key": e["key"], "lon": got["lon"], "lat": got["lat"], "frame": got["frame"], "tone": tone.VERSION}
        folder = SITE / e["id"]
        if drawn.get(e["id"]) != mark or not (folder / "then.webp").exists() or not (folder / "now.webp").exists():
            write_pictures(e["key"], got, folder, quality)
        now_drawn[e["id"]] = mark
    (DATA / "drawn.json").write_text(json.dumps(now_drawn, indent=0, ensure_ascii=False) + "\n")
    for folder in SITE.iterdir():
        if folder.is_dir() and folder.name not in now_drawn:
            shutil.rmtree(WORK / "removed" / folder.name, ignore_errors=True)
            folder.rename(WORK / "removed" / folder.name)
    total = sum(p.stat().st_size for p in SITE.rglob("*.webp"))
    while total > BUDGET and quality > 30:
        quality -= 8
        for path in SITE.rglob("*.webp"):
            path.write_bytes(webp(Image.open(path).convert("L" if path.stem == "then" else "RGB"), quality))
        total = sum(p.stat().st_size for p in SITE.rglob("*.webp"))

    index = []
    for e in entries:
        row = {k: e[k] for k in ("id", "name", "province", "also")}
        row["group"] = common.group(e["province"])
        if e["key"] in game:
            s = game[e["key"]]
            row.update(
                lon=s["lon"], lat=s["lat"], date=s["date"], photo=s["photo"], offset_m=None, blocks=None,
                then=f"/game/scenes/{s['id']}.webp", now=f"/game/today/{s['id']}.webp", today=s["today"], game=s["id"],
            )  # fmt: skip
        else:
            got = state[e["key"]]["accepted"]
            row.update(
                lon=got["lon"], lat=got["lat"], date=got["date"], photo=got["frame"],
                offset_m=got["offset_m"], blocks=got["blocks"],
                then=f"/atlas/{e['id']}/then.webp", now=f"/atlas/{e['id']}/now.webp", today=state[e["key"]]["today"],
            )  # fmt: skip
        index.append(row)
    checked = {s["id"]: s for s in json.loads((common.ROOT / "data" / "game" / "scenes.json").read_text())}
    for row in index:
        if "game" in row:
            row.update(offset_m=checked[row["game"]]["offset_m"], blocks=checked[row["game"]]["blocks"])
    index.sort(key=lambda r: r["id"])
    (SITE / "index.json").write_text(json.dumps(index, separators=(",", ":"), ensure_ascii=False) + "\n")

    states = [(p.stem, json.loads(p.read_text())) for p in sorted((WORK / "state").glob("*.json"))]
    refused = {cid: row["reasons"] for cid, row in states if row["reasons"] and not row.get("accepted")}
    (DATA / "refusals.json").write_text(json.dumps(refused, indent=0, ensure_ascii=False) + "\n")

    seen_path = WORK / "sheeted.json"
    seen = json.loads(seen_path.read_text()) if seen_path.exists() else {"ids": [], "sheets": 0}
    new = [r for r in index if "game" not in r and r["id"] not in seen["ids"]]
    for start in range(0, len(new), 12):
        seen["sheets"] += 1
        print("sheet", sheet(new[start : start + 12], seen["sheets"]))
    seen["ids"] += [r["id"] for r in new]
    seen_path.write_text(json.dumps(seen) + "\n")
    print(len(index), "entries,", len(index) - len(game), "beyond the game,", round(total / 1e6), "MB")


if __name__ == "__main__":
    main()
