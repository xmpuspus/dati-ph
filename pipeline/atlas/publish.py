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
import cv2
import fetch_open as fo
import gate
import numpy as np
import rasterio
import screen
import tone
from common import DATA, SITE, WORK
from game_today import PERIOD, lift
from PIL import Image, ImageDraw

MIN_CLEAR = 0.85
BUDGET = 112_000_000
SHORT = {
    "Bongo Island in the Moro Gulf": "Bongo Island",
    "Agos River mouth at Infanta": "Agos River mouth",
    "Malanut Bay near Quezon": "Malanut Bay",
}
# The median land colour (red, green, blue over their mean) of the first 75 places.
LAND_COLOUR = np.array([0.95, 1.19, 0.86])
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


def centre_of(row):
    return [row["accepted"]["lon"], row["accepted"]["lat"]]


def stale(cid, row):
    """Tell whether the saved recent picture is missing or was cut for another window."""
    today = row.get("today")
    return not today or today.get("centre") != centre_of(row) or not (WORK / "open" / cid / "now.png").exists()


def recent(job):
    """Fetch today's view of an accepted place, or refuse the place.

    The recent picture depends on the ground alone, so another strip cannot help.
    A search over many more days comes before a refusal.
    """
    cid, row = job
    got = row["accepted"]
    place = {"id": cid, "lon": got["lon"], "lat": got["lat"]}
    row.pop("today", None)
    (WORK / "open" / cid / "now.png").unlink(missing_ok=True)
    UNREAD.discard(cid)
    for tries in (PERIOD["tries"], 40):
        try:
            note = fo.build(place, {**PERIOD, **row.get("now_period", {}), "tries": tries}, None)
        except Exception as e:  # noqa: BLE001 -- the next run tries again
            return cid, f"not read: {type(e).__name__}"
        if "error" not in note and note["clear_share"] >= MIN_CLEAR:
            # The centre ties the recent picture to the window of the old one.
            row["today"] = {"date": note["date"], "satellite": note["satellite"], "centre": centre_of(row)}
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
    got = row["accepted"]
    if cid in skip and skip[cid]["frame"] == got["frame"]:
        return skip[cid]["why"]
    cut = np.asarray(Image.open(WORK / "cut" / f"{cid}.png"))
    ref = reference(cid, got)
    if screen.cloud_share(cut, ref) > screen.MAX_CLOUD:
        return "cloud"
    out = np.asarray(tone.tone(cut, ref), "f4")
    ground = tone.ground_mask(cut, ref)
    spread = float(np.percentile(out[ground], 90) - np.percentile(out[ground], 10))
    detail = tone.detail(cut, ref)
    got["detail"] = round(detail, 2)
    # A person who kept the pair outranks the measure.
    graded = f"{cid} {got['frame']} {got['lon']}" in graded_keep()
    if not graded and detail < screen.MIN_DETAIL and spread < screen.MIN_SPREAD:
        return f"too hazy (detail {detail:.2f}, ground grey spread {spread:.0f})"
    return None


def drop_overlaps(shown, taken=()):
    """Keep the better of two places that overlap too much: a kept grade first, then the clearer photo.

    Only places that have their recent picture compete, so a loser never leaves a hole.
    """
    centres = [*taken, *(common.metres(s["lon"], s["lat"]) for s in common.game_scenes())]
    kept = []
    graded = graded_keep()

    def worth(entry):
        cid, row = entry
        got = row["accepted"]
        kept_by_eye = f"{cid} {got['frame']} {got['lon']}" in graded
        return (not kept_by_eye, (got.get("cloud") or 0) - (got.get("detail") or 0) / 50, cid)

    for cid, row in sorted(shown, key=worth):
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


def balance(picture, ref):
    """Give every recent picture the same mild colour correction.

    Each band is stretched on its own, which can turn land red or the sea violet.
    Land moves halfway to the land colour of the whole atlas, and water keeps no
    more red than green.
    """
    a = np.asarray(picture, "f4")
    land = tone.ground_mask(np.asarray(picture.convert("L")), ref)
    colour = np.median(a[land], axis=0)
    gain = np.clip(np.sqrt(LAND_COLOUR / (colour / colour.mean())), 0.88, 1.15)
    out = a * gain
    spread = screen.small(ref)
    spread = np.sqrt(np.maximum(cv2.blur(spread * spread, (7, 7)) - cv2.blur(spread, (7, 7)) ** 2, 0))
    water = cv2.resize((spread < 3).astype("f4"), (a.shape[1], a.shape[0]))
    out[..., 0] -= water * np.maximum(out[..., 0] - out[..., 1], 0)
    # Violet is more blue than red, and more red than green. No ground looks like that.
    red, green, blue = out[..., 0], out[..., 1], out[..., 2]
    violet = cv2.GaussianBlur(((blue > red + 8) & (red > green - 4)).astype("f4"), (0, 0), 2)
    out[..., 0] = red - violet * np.maximum(red - (green - 0.3 * np.maximum(blue - green, 0)), 0)
    # Magenta is red and blue both well above green: the same excess of haze in two bands.
    red, green, blue = out[..., 0], out[..., 1], out[..., 2]
    magenta = cv2.GaussianBlur(((red > green + 8) & (blue > green + 6)).astype("f4"), (0, 0), 2)
    out[..., 0] = red - magenta * np.maximum(red - green * 1.05, 0)
    out[..., 2] = blue - magenta * np.maximum(blue - green, 0)
    # Haze in a shadow can paint bright blue streaks across a forest.
    ground = cv2.resize(land.astype("u1"), (a.shape[1], a.shape[0]), interpolation=cv2.INTER_NEAREST) > 0
    red, green, blue = out[..., 0], out[..., 1], out[..., 2]
    streak = ground & (green > red + 25) & (blue > green + 6) & (blue < green + 40)
    out[..., 2] = np.where(streak, green * 0.85, blue)
    return Image.fromarray(np.clip(out, 0, 255).astype("u1"))


def write_pictures(cid, got, folder, quality):
    folder.mkdir(parents=True, exist_ok=True)
    cut = Image.open(WORK / "cut" / f"{cid}.png")
    now = lift(Image.open(WORK / "open" / cid / "now.png").convert("RGB"))
    ref = reference(cid, got)
    now = balance(now, ref)
    (folder / "then.webp").write_bytes(webp(tone.tone(cut, ref), quality))
    (folder / "now.webp").write_bytes(webp(now, quality))


def refuse(cid, row, folder):
    """Take a pair out because its two pictures do not show the same ground."""
    dx, dy, _ = gate.shift(folder / "then.webp", folder / "now.webp")
    row["reasons"].append(f"the two pictures lie {abs(dx)} m and {abs(dy)} m apart")
    del row["accepted"]
    common.save_state(cid, row)
    shutil.rmtree(folder)
    print("shifted", cid, dx, dy, flush=True)


def game_name(entry, scene, label):
    """Use the scene's own place name where the town table only gives a distance."""
    if " km " not in label and scene["id"] != "g017":
        return None
    name = "San Roque Dam" if scene["id"] == "g017" else SHORT.get(scene["place"], scene["place"])
    return name, scene["province"], scene["town"]


def held(drawn, states, old):
    """Return the published ids to keep as they are: still accepted, but not read again yet.

    Only a complete answer removes a published place. A silent archive does not.
    """
    out = []
    for pid, mark in drawn.items():
        row = states.get(mark["place"], {})
        whole = all((SITE / pid / f"{kind}.webp").exists() for kind in ("then", "now"))
        if pid in old and whole and row.get("accepted") and stale(mark["place"], row):
            out.append(pid)
    return out


def game_pairs(game, seen_by_eye):
    """Return the game pairs without a clear match, and stop on a shifted one that nobody has seen."""
    public = common.ROOT / "app" / "public" / "game"
    unclear = []
    for key in game:
        verdict = gate.judge(public / "scenes" / f"{key}.webp", public / "today" / f"{key}.webp")
        if f"game {key}" in seen_by_eye or verdict == "same":
            continue
        if verdict == "shifted":
            sys.exit(f"game pair {key}: the two pictures do not show the same ground")
        unclear.append(f"game {key}")
    return unclear


def names(entries, spots, ids=(), used=()):
    """Give each entry its name, a direction or number where two share one, and a slug."""
    ids, used = set(ids), set(used)
    for e in entries:
        centre = common.metres(e["lon"], e["lat"])
        town, province = common.label(spots, centre)
        own = None
        if scene := e.get("scene"):
            own = game_name(e, scene, town)
        if own:
            town, province = own[0], own[1]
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
        also = common.also(spots, centre, town)
        if own and own[2] != name and own[2] not in {a["name"] for a in also}:
            also = sorted([*also, {"name": own[2], "province": province}], key=lambda a: a["name"])
        e.update(id=cid, name=name, province=province, also=also)


def graded_keep():
    """Return the marks of the windows that a checker kept, so that no one grades them twice."""
    path = WORK / "keep.json"
    graded = json.loads(path.read_text()) if path.exists() else {}
    return {f"{i} {photo} {lon}" for i, (photo, lon, _) in graded.items()}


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
    lost = [v["place"] for v in drawn.values() if v["place"] not in known]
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
            # Another strip may still give a clear photo of the same town.
            row["reasons"].append(why)
            del row["accepted"]
            common.save_state(cid, row)
        else:
            accepted.append((cid, row))
    fo.CONFIG.update(width=1200, height=900)
    waiting = [(cid, row) for cid, row in accepted if stale(cid, row)]
    with cf.ThreadPoolExecutor(8) as pool:
        for i, (cid, what) in enumerate(pool.map(recent, waiting), 1):
            print(i, len(waiting), cid, what, flush=True)
    # The fit grid was 1840 by 1380, and fo.grid must return it again for the reference.
    fo.CONFIG.update(width=1840, height=1380)

    old = {}
    if (SITE / "index.json").exists():
        old = {r["id"]: r for r in json.loads((SITE / "index.json").read_text())}
    # A place goes on the map only with a checker's KEEP grade for this very window.
    graded = json.loads((DATA / "graded.json").read_text())

    def checked_by_eye(cid, got):
        return graded.get(cid) == [got["frame"], got["lon"], got["lat"]]

    waiting_grade = [cid for cid, row in accepted if "accepted" in row and not checked_by_eye(cid, row["accepted"])]
    print(len(waiting_grade), "places wait for a grade", flush=True)
    accepted_graded = [(cid, row) for cid, row in accepted if "accepted" in row and cid not in waiting_grade]
    keep = [p for p in held(drawn, dict(accepted_graded), old) if drawn[p]["place"] in graded]
    waiting_keys = {drawn[pid]["place"] for pid in keep}
    shown = drop_overlaps(
        [(cid, row) for cid, row in accepted_graded if cid not in waiting_keys and not stale(cid, row)],
        [common.metres(old[pid]["lon"], old[pid]["lat"]) for pid in keep],
    )
    spots = common.placed(common.places())
    checked = {s["id"]: s for s in json.loads((common.ROOT / "data" / "game" / "scenes.json").read_text())}
    game = {s["id"]: s for s in common.game_scenes()}
    entries = [{"key": k, "lon": s["lon"], "lat": s["lat"], "scene": checked[k]} for k, s in game.items()]
    entries += [{"key": cid, "lon": r["accepted"]["lon"], "lat": r["accepted"]["lat"]} for cid, r in shown]
    names(entries, spots, keep, {f"{old[p]['name']}|{old[p]['province']}" for p in keep})

    state = dict(shown)
    quality = 70
    now_drawn, unclear = {pid: drawn[pid] for pid in keep}, []
    stretched = {}
    for e in entries:
        if e["key"] not in state:
            continue
        got = state[e["key"]]["accepted"]
        if state[e["key"]]["today"]["centre"] != [got["lon"], got["lat"]]:
            sys.exit(f"{e['id']}: the recent picture was cut for another window")
        mark = {"place": e["key"], "lon": got["lon"], "lat": got["lat"], "frame": got["frame"], "tone": tone.VERSION}
        folder = SITE / e["id"]
        if drawn.get(e["id"]) != mark or not (folder / "then.webp").exists() or not (folder / "now.webp").exists():
            write_pictures(e["key"], got, folder, quality)
        verdict = gate.judge(folder / "then.webp", folder / "now.webp")
        if verdict == "shifted":
            refuse(e["key"], state.pop(e["key"]), folder)
            continue
        if verdict == "unclear":
            unclear.append(e["id"])
        if len(far := gate.stretched(folder / "then.webp", folder / "now.webp")) >= 2:
            stretched[e["id"]] = far
        now_drawn[e["id"]] = mark
    entries = [e for e in entries if e["key"] in state or e["key"] in game]
    seen_by_eye = json.loads((DATA / "seen.json").read_text()) if (DATA / "seen.json").exists() else {}
    unclear += game_pairs(game, seen_by_eye)
    unclear = [u for u in unclear if u not in seen_by_eye]
    (DATA / "look.json").write_text(json.dumps(unclear, indent=0) + "\n")
    print("for a person to look at, no clear match:", len(unclear), flush=True)
    # Steep ground bends a picture too, so a person decides about these.
    (DATA / "stretched.json").write_text(json.dumps(stretched, indent=0) + "\n")
    print("for a person to look at, parts far off:", len(stretched), flush=True)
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
    index += [old[pid] for pid in keep]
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
    marks = {r["id"]: f"{r['id']} {r['photo']} {r['lon']}" for r in index if "game" not in r}
    kept = graded_keep()
    new = [r for r in index if "game" not in r and marks[r["id"]] not in kept and marks[r["id"]] not in seen["ids"]]
    for start in range(0, len(new), 12):
        seen["sheets"] += 1
        print("sheet", sheet(new[start : start + 12], seen["sheets"]))
    seen["ids"] += [marks[r["id"]] for r in new]
    seen_path.write_text(json.dumps(seen) + "\n")
    print(len(index), "entries,", len(index) - len(game), "beyond the game,", round(total / 1e6), "MB")


if __name__ == "__main__":
    main()
