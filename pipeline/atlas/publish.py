"""Fetch the recent picture of each accepted place, and write the atlas for the site.

Writes app/public/atlas/<id>/then.webp and now.webp, app/public/atlas/index.json,
data/atlas/refusals.json and the contact sheets of the new places.

Usage: publish.py
"""

import concurrent.futures as cf
import io
import json
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import common
import fetch_open as fo
from common import DATA, SITE, WORK
from game_today import PERIOD, lift
from PIL import Image, ImageDraw
from render import tone

MIN_CLEAR = 0.85
BUDGET = 112_000_000


def recent(job):
    """Fetch today's view of an accepted place, or refuse the place."""
    cid, row = job
    got = row["accepted"]
    place = {"id": cid, "lon": got["lon"], "lat": got["lat"]}
    try:
        note = fo.build(place, PERIOD, None)
    except Exception as e:  # noqa: BLE001 -- the next run tries again
        return cid, f"not read: {type(e).__name__}"
    if note.get("error", "").startswith("could not read"):
        return cid, note["error"]
    if "error" in note or note["clear_share"] < MIN_CLEAR:
        row["reasons"].append("recent picture not clear")
        row["closed"] = True
        del row["accepted"]
    else:
        row["today"] = {"date": note["date"], "satellite": note["satellite"]}
    common.save_state(cid, row)
    return cid, "today" if "today" in row else "no clear recent picture"


def drop_overlaps(accepted):
    """Keep the earlier of two places that overlap too much. Parallel workers can accept both."""
    centres = [common.metres(s["lon"], s["lat"]) for s in common.game_scenes()]
    kept = []
    for cid, row in sorted(accepted, key=lambda kv: (kv[1].get("order", 1e9), kv[0])):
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


def webp(img, quality):
    out = io.BytesIO()
    img.save(out, "WEBP", quality=quality, method=4)
    return out.getvalue()


def write_pictures(cid, folder, quality):
    folder.mkdir(parents=True, exist_ok=True)
    then = tone(Image.open(WORK / "cut" / f"{cid}.png"))
    now = lift(Image.open(WORK / "open" / cid / "now.png").convert("RGB"))
    (folder / "then.webp").write_bytes(webp(then, quality))
    (folder / "now.webp").write_bytes(webp(now, quality))


def names(entries, towns):
    """Give each entry the nearest town, a direction where two share one, and a lasting slug."""
    used_ids = {e["id"] for e in entries if e.get("id")}
    used_names = {e["name"] for e in entries if e.get("name")}
    for e in entries:
        if e.get("name"):
            continue
        town, province, way = common.nearest_town(towns, e["lon"], e["lat"])
        name, n = town, 1
        while f"{name}|{province}" in used_names:
            n += 1
            name = f"{town}, {way}" if n == 2 else f"{town}, {way} {n - 1}"
        used_names.add(f"{name}|{province}")
        base = cid = common.slug(f"{name} {province}")
        while cid in used_ids:
            n += 1
            cid = f"{base}-{n}"
        used_ids.add(cid)
        e.update(id=cid, name=f"{name}|{province}")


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


def main():
    for d in (SITE, DATA, WORK / "sheets", WORK / "now"):
        d.mkdir(parents=True, exist_ok=True)
    states = [(p.stem, json.loads(p.read_text())) for p in sorted((WORK / "state").glob("*.json"))]
    accepted = drop_overlaps([(cid, row) for cid, row in states if row.get("accepted")])
    fo.CONFIG.update(width=1200, height=900)
    fo.OUT = WORK / "open"
    waiting = [(cid, row) for cid, row in accepted if "today" not in row]
    with cf.ThreadPoolExecutor(8) as pool:
        for i, (cid, what) in enumerate(pool.map(recent, waiting), 1):
            print(i, len(waiting), cid, what, flush=True)

    shown = [(cid, row) for cid, row in accepted if "today" in row and "accepted" in row]
    towns = [t for t in common.places() if t[2] == "town"]
    old = {e["key"]: e for e in json.loads((DATA / "names.json").read_text())} if (DATA / "names.json").exists() else {}
    entries = []
    for scene in common.game_scenes():
        kept = old.get(scene["id"], {})
        entries.append({"key": scene["id"], "lon": scene["lon"], "lat": scene["lat"], **kept})
    for cid, row in shown:
        kept = old.get(cid, {})
        entries.append({"key": cid, "lon": row["accepted"]["lon"], "lat": row["accepted"]["lat"], **kept})
    names(entries, towns)
    (DATA / "names.json").write_text(
        json.dumps([{k: e[k] for k in ("key", "id", "name")} for e in entries], ensure_ascii=False, indent=0) + "\n"
    )

    state = dict(shown)
    game = {s["id"]: s for s in common.game_scenes()}
    quality = 70
    for e in entries:
        if e["key"] in state and not (SITE / e["id"] / "now.webp").exists():
            write_pictures(e["key"], SITE / e["id"], quality)
    wanted = {e["id"] for e in entries if e["key"] in state}
    for folder in SITE.iterdir():
        if folder.is_dir() and folder.name not in wanted:
            folder.rename(WORK / f"removed-{folder.name}")
    total = sum(p.stat().st_size for p in SITE.rglob("*.webp"))
    while total > BUDGET and quality > 30:
        quality -= 8
        for path in SITE.rglob("*.webp"):
            path.write_bytes(webp(Image.open(path).convert("L" if path.stem == "then" else "RGB"), quality))
        total = sum(p.stat().st_size for p in SITE.rglob("*.webp"))

    index = []
    for e in entries:
        name, province = e["name"].split("|")
        row = {"id": e["id"], "name": name, "province": province, "group": common.group(province)}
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
