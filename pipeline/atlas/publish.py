"""Fetch the recent picture of each accepted place, and write the atlas for the site.

Writes app/public/atlas/<id>/then.webp and now.webp, app/public/atlas/index.json,
data/atlas/refusals.json and the contact sheets of the new places.

A place that has not changed stays on the site as it is. The list of the site and
data/atlas/candidates.json hold the fit of each published place, so this works in a new
copy of the repository too. The new pictures and their dates go to the site together.

Usage: publish.py | publish.py --check

--check works offline and writes nothing. It names each published place that a publish
would lose, and ends with exit code 1 if there is one.
"""

import concurrent.futures as cf
import hashlib
import io
import json
import math
import shutil
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]
sys.dont_write_bytecode |= "--check" in sys.argv  # the check writes nothing, not even __pycache__

import common
import cv2
import fetch_open as fo
import gate
import numpy as np
import rasterio
import screen
import tone
from common import DATA, SITE, WORK, read_json
from game_today import PERIOD, lift, stale_map
from PIL import Image, ImageDraw

MIN_CLEAR = 0.85
BUDGET = 112_000_000
QUALITY = 70
NOW_TONE = 1  # raise this when balance() or game_today.lift() changes, so that each recent picture is made again
SHORT = {
    "Bongo Island in the Moro Gulf": "Bongo Island",
    "Agos River mouth at Infanta": "Agos River mouth",
    "Malanut Bay near Quezon": "Malanut Bay",
}
# People built the dam after the old photo. Corregidor Bay is in Bataan in the town table, but the island is in Cavite.
OWN_NAME = {"g017": "San Roque Dam", "g042": "Corregidor Island"}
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


def window_of(row):
    """Return the photo and the position of a fit, or None. A checker keeps one window, and not a place as such."""
    got = row.get("accepted")
    return (got["frame"], got["lon"], got["lat"]) if got else None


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


def skipped(cid, got, skip):
    """Return why a person took this photo out, or None."""
    return skip[cid]["why"] if cid in skip and skip[cid]["frame"] == got["frame"] else None


def unfit(cid, row):
    """Return why a place must not be shown, measured on its cut."""
    got = row["accepted"]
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


def files_of(pid):
    """Return the paths of the old and the recent picture of a published place."""
    return [SITE / pid / f"{kind}.webp" for kind in ("then", "now")]


def new_pictures(cid, got):
    """Make the old and the recent picture of a place. They stay in memory until every pair is judged."""
    cut = Image.open(WORK / "cut" / f"{cid}.png")
    now = lift(Image.open(WORK / "open" / cid / "now.png").convert("RGB"))
    ref = reference(cid, got)
    return [io.BytesIO(fo.webp(picture, QUALITY, 4)) for picture in (tone.tone(cut, ref), balance(now, ref))]


def refuse(cid, row, pair):
    """Take a pair out because its two pictures do not show the same ground."""
    dx, dy, _ = gate.shift(*pair)
    row["reasons"].append(f"the two pictures lie {abs(dx)} m and {abs(dy)} m apart")
    del row["accepted"]
    common.save_state(cid, row)
    print("shifted", cid, dx, dy, flush=True)


def game_name(scene, label):
    """Use the scene's own place name where the town table only gives a distance or a poor name."""
    if " km " not in label and scene["id"] not in OWN_NAME:
        return None
    return OWN_NAME.get(scene["id"]) or SHORT.get(scene["place"], scene["place"]), scene["province"]


def mark_of(cid, row):
    """Return all that the two pictures of a place depend on. When it changes, publish.py makes them again."""
    got, today = row["accepted"], row.get("today") or {}
    return {
        "place": cid,
        "lon": got["lon"],
        "lat": got["lat"],
        "frame": got["frame"],
        "tone": tone.VERSION,
        "now": today.get("date"),
        "now_tone": NOW_TONE,
    }


def whole(pid):
    """Tell whether both pictures of a published place are on the site."""
    return all(path.exists() for path in files_of(pid))


def unchanged(pid, mark, row, old):
    """Tell whether the pictures on the site still belong to the fit. Such a place needs no cut and no download."""
    if pid not in old or not row.get("accepted") or not whole(pid):
        return False
    centre = (row.get("today") or {}).get("centre")
    return mark == mark_of(mark["place"], row) and centre == centre_of(row)


def held(drawn, states, old, changed=()):
    """Return the published ids to keep as they are: still accepted, but not read again yet.

    Only a complete answer removes a published place. A silent archive does not. The places in
    changed have a new recent picture, and they keep the old one until a person has seen it.
    """
    out = []
    for pid, mark in drawn.items():
        row = states.get(mark["place"], {})
        waits = mark["place"] in changed or (row.get("accepted") and stale(mark["place"], row))
        if pid in old and whole(pid) and waits:
            out.append(pid)
    return out


def fingerprint(*pictures):
    """Return a short mark of the bytes of these pictures. Each one is a path, or a file in memory."""
    data = [p.getvalue() if isinstance(p, io.BytesIO) else p.read_bytes() for p in pictures]
    return hashlib.sha256(b"".join(data)).hexdigest()[:16]


def noted(notes, name, frame, lon, lat, now):
    """Tell whether a person has looked at this pair. A note holds for one photo, one position and one recent picture."""
    note = notes.get(name)
    return bool(note) and [note[k] for k in ("frame", "lon", "lat", "now")] == [frame, lon, lat, fingerprint(now)]


def game_verdict(scene, notes):
    """Compare the two pictures of a game scene. A person's note outranks the measure, but not a lost picture."""
    then, now = (common.GAME_SITE / kind / f"{scene['id']}.webp" for kind in ("scenes", "today"))
    verdict = gate.judge(then, now)
    return "same" if noted(notes, f"game {scene['id']}", scene["photo"], scene["lon"], scene["lat"], now) else verdict


def game_pairs(game, notes):
    """Return the game pairs without a clear match, and stop on a shifted one that nobody has seen."""
    verdicts = {key: game_verdict(scene, notes) for key, scene in game.items()}
    if shifted := [key for key, verdict in verdicts.items() if verdict == "shifted"]:
        sys.exit(f"game pair {' '.join(shifted)}: the two pictures do not show the same ground")
    return [f"game {key}" for key, verdict in verdicts.items() if verdict == "unclear"]


def names(entries, spots, ids=(), used=()):
    """Give each entry its name, a direction or number where two share one, and a slug."""
    ids, used = set(ids), set(used)
    for e in entries:
        centre = common.metres(e["lon"], e["lat"])
        town, province = common.label(spots, centre)
        if (scene := e.get("scene")) and (own := game_name(scene, town)):
            town, province = own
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
        e.update(id=cid, name=name, province=province, also=towns_beside(e, name, spots))


def towns_beside(entry, name, spots):
    """List the other towns whose centre lies in the picture. A picture beside a town can have the name "Town, west"."""
    return common.also(spots, common.metres(entry["lon"], entry["lat"]), name.split(",")[0])


def known_game_entries(old, game):
    """Return the map entry of each game photo that is on the map already. Its name is its address, so it must stay."""
    return {e["game"]: e for e in old.values() if "game" in e and not stale_map([e], game)}


def graded_keep():
    """Return the marks of the windows that a checker kept. Every copy of the repository reads the same list."""
    return {f"{i} {photo} {lon}" for i, (photo, lon, *_) in common.graded().items()}


def draw_sheet(rows, path):
    """Draw twelve pairs, old beside recent, with the id under each. A row holds the id and the two pictures."""
    w, h, label = 300, 225, 16
    page = Image.new("RGB", (w * 4, (h + label) * 6), "white")
    draw = ImageDraw.Draw(page)
    for i, (name, *pair) in enumerate(rows):
        x, y = (i % 2) * w * 2, (i // 2) * (h + label)
        for k, picture in enumerate(pair):
            page.paste(Image.open(picture).convert("RGB").resize((w - 3, h)), (x + k * w, y))
        draw.text((x + 4, y + h + 2), name, fill="black")
    for quality in (60, 50, 40, 30):
        page.save(path, quality=quality)
        if path.stat().st_size < 400_000:
            break
    return path


def side_of(centre, at):
    ways = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
    return ways[round(math.degrees(math.atan2(centre[0] - at[0], centre[1] - at[1])) / 45) % 8]


def lacks(pid, mark, row, old):
    """Return what a publish needs for a published place and cannot find, or None."""
    if row is None:
        return "no fit result in tmp/atlas/state, and data/atlas/candidates.json or index.json does not list it"
    if not row.get("accepted") or unchanged(pid, mark, row, old):
        return None
    cid = mark["place"]
    landsat = any((WORK / "open" / cid / f"{year}.png").exists() for year in ("1990", "2001"))
    if landsat and (WORK / "cut" / f"{cid}.png").exists():
        return None
    return "its pictures must be made again, and tmp/atlas lacks its cut or its Landsat picture"


def guard(states, drawn, old):
    """Stop when a publish would remove a photo only because a file is gone."""
    lost = [f"{pid}: {why}" for pid, m in drawn.items() if (why := lacks(pid, m, states.get(m["place"]), old))]
    if not drawn and not states and any(SITE.glob("*/then.webp")):
        lost = ["all: no fit result and no data/atlas/drawn.json"]
    if lost:
        sys.exit(f"{lost[0]}\n{len(lost)} published places lack a file. publish.py --check names them. Nothing was written.")


def work_mark(cid):
    """Return a mark of the two files that the pictures of a place come from, or None without them."""
    files = WORK / "cut" / f"{cid}.png", WORK / "open" / cid / "now.png"
    return fingerprint(*files) if all(path.exists() for path in files) else None


def changed_since(cid, got, graded):
    """Tell whether a checker kept this window with another recent picture than the one of today."""
    kept = graded.get(cid, [])
    same = len(kept) == 4 and kept[:3] == [got["frame"], got["lon"], got["lat"]]
    return same and work_mark(cid) not in (None, kept[3])


def checked_by_eye(cid, got, graded):
    """Tell whether a checker gave this very pair a KEEP grade. No other place goes on the map."""
    window = [got["frame"], got["lon"], got["lat"]]
    return graded.get(cid, [])[:3] == window and not changed_since(cid, got, graded)


def loss(pid, mark, row, stays, taken, skip, graded):
    """Return why a publish would take a place off the map, or None. A changed place goes through the tests of main()."""
    cid = mark["place"]
    if not (got := row.get("accepted")):
        return f"the fit was refused: {', '.join(row['reasons'])}"
    if why := skipped(cid, got, skip) or (not stays and unfit(cid, row)):
        return why
    if whole(pid) and changed_since(cid, got, graded):
        stays = True  # the page keeps its pictures until a person has seen the new one
    elif not checked_by_eye(cid, got, graded):
        return "graded.json has no KEEP grade for this window"
    if common.crowded(common.metres(got["lon"], got["lat"]), taken):
        return "its window overlaps a game photo or another place"
    if not stays and stale(cid, row):
        return "its recent picture must be downloaded, so this check cannot tell"
    if gate.judge(*(files_of(pid) if stays else new_pictures(cid, got))) == "shifted":
        return "the two pictures do not show the same ground"
    return None


def game_loss(entry, game, checked, notes):
    """Return why a publish would take a game photo off the map, or None."""
    if entry["game"] not in game or entry["game"] not in checked:
        return "the game does not have this photo"
    if stale_map([entry], game):
        return "the game shows another photo or another day under this number"
    if game_verdict(game[entry["game"]], notes) == "shifted":
        return "the two pictures do not show the same ground"
    return None


def check():
    """Name each published place that a publish would lose. Return the exit code."""
    old, drawn, states = common.on_site(), common.drawn(), common.states()
    skip, notes, graded, checked = common.skipped(), common.notes(), common.graded(), common.checked_scenes()
    game = {s["id"]: s for s in common.game_scenes()}
    CANDIDATES.update(common.candidates())
    fo.OUT = WORK / "open"
    games = [common.metres(s["lon"], s["lat"]) for s in game.values()]
    settled = {pid for pid, m in drawn.items() if unchanged(pid, m, states.get(m["place"], {}), old)}
    taken = [*games, *(common.metres(old[pid]["lon"], old[pid]["lat"]) for pid in settled)]

    def why(pid):
        mark = drawn.get(pid)
        try:
            if pid not in old:
                return "index.json does not list it"
            if "game" in old[pid]:
                return game_loss(old[pid], game, checked, notes)
            if mark is None:
                return "drawn.json does not list it"
            row, stays = states.get(mark["place"]), pid in settled
            return lacks(pid, mark, row, old) or loss(pid, mark, row, stays, games if stays else taken, skip, graded)
        except OSError as e:
            return f"a picture is missing or damaged: {e}"

    every = [*old, *(pid for pid in drawn if pid not in old)]
    with cf.ThreadPoolExecutor(8) as pool:
        lost = [f"{pid}: {reason}" for pid, reason in zip(every, pool.map(why, every), strict=True) if reason]
    print(*lost, f"{len(every) - len(lost)} of {len(every)} places have what a publish needs", sep="\n")
    return 1 if lost else 0


def candidate_rows(places, states):
    """Return what a new copy of the repository needs beside the list of the site."""
    rows = {cid: {k: CANDIDATES[cid][k] for k in ("lon", "lat")} for cid in places}
    return {cid: row | {k: states[cid][k] for k in ("now_period",) if k in states[cid]} for cid, row in rows.items()}


def main():
    states, drawn, old = common.states(), common.drawn(), common.on_site([])
    guard(states, drawn, old)
    skip, notes, graded, checked = common.skipped(), common.notes(), common.graded(), common.checked_scenes()
    game = {s["id"]: s for s in common.game_scenes()}
    # The game shows some places of the map now, so their old work files must not compete with the game photo.
    in_game = {(s["photo"], s["lon"], s["lat"]) for s in game.values()}
    states = {cid: row for cid, row in states.items() if window_of(row) not in in_game}
    unclear_games = game_pairs(game, notes)
    for d in (SITE, DATA, WORK / "state", WORK / "sheets", WORK / "now", WORK / "removed"):
        d.mkdir(parents=True, exist_ok=True)
    CANDIDATES.update(common.candidates())
    fo.OUT = WORK / "open"
    # These stay on the site as they are, by place. Only a person's decision takes one out.
    settled = {m["place"]: pid for pid, m in drawn.items() if unchanged(pid, m, states.get(m["place"], {}), old)}
    accepted = []
    for cid, row in states.items():
        if not row.get("accepted"):
            continue
        if why := skipped(cid, row["accepted"], skip) or (cid not in settled and unfit(cid, row)):
            # Another strip may still give a clear photo of the same town.
            row["reasons"].append(why)
            del row["accepted"]
            common.save_state(cid, row)
        else:
            accepted.append((cid, row))
    fo.CONFIG.update(width=1200, height=900)
    waiting = [(cid, row) for cid, row in accepted if cid not in settled and stale(cid, row)]
    with cf.ThreadPoolExecutor(8) as pool:
        for i, (cid, what) in enumerate(pool.map(recent, waiting), 1):
            print(i, len(waiting), cid, what, flush=True)
    # The fit grid was 1840 by 1380, and fo.grid must return it again for the reference.
    fo.CONFIG.update(width=1840, height=1380)

    waiting_grade = [cid for cid, row in accepted if "accepted" in row and not checked_by_eye(cid, row["accepted"], graded)]
    if waiting_grade:
        print(len(waiting_grade), "places wait for a person. Run pipeline/atlas/grade.py to see them.", flush=True)
    ready = {cid: row for cid, row in accepted if "accepted" in row and cid not in waiting_grade}
    # A new game photo of the same ground still comes before a place on the map.
    drop_overlaps([(cid, ready[cid]) for cid in settled if cid in ready])
    ready = {cid: row for cid, row in ready.items() if "accepted" in row}
    settled = {cid: pid for cid, pid in settled.items() if cid in ready}
    others = {pid: mark for pid, mark in drawn.items() if mark["place"] not in settled}
    changed = {cid for cid in waiting_grade if changed_since(cid, states[cid]["accepted"], graded)}
    keep = [p for p in held(others, ready, old, changed) if drawn[p]["place"] in graded]
    stay = [*settled.values(), *keep]
    done = {drawn[pid]["place"] for pid in stay}
    shown = drop_overlaps(
        [(cid, row) for cid, row in ready.items() if cid not in done and not stale(cid, row)],
        [common.metres(old[pid]["lon"], old[pid]["lat"]) for pid in stay],
    )
    spots = common.placed(common.places())
    before = known_game_entries(old, game)
    entries = [{"key": k, "lon": s["lon"], "lat": s["lat"], "scene": checked[k]} for k, s in game.items() if k not in before]
    entries += [{"key": cid, "lon": r["accepted"]["lon"], "lat": r["accepted"]["lat"]} for cid, r in shown]
    named = [*stay, *(e["id"] for e in before.values())]
    names(entries, spots, named, {f"{old[p]['name']}|{old[p]['province']}" for p in named})
    for key, e in [*before.items(), *((cid, old[pid]) for cid, pid in settled.items())]:
        same = {k: e[k] for k in ("id", "name", "province", "lon", "lat")}
        entries.append({"key": key, **same, "also": towns_beside(e, e["name"], spots)})

    state = dict(shown) | {cid: ready[cid] for cid in settled}
    now_drawn, unclear = {pid: drawn[pid] for pid in keep}, []
    stretched, made = {}, {}
    for e in entries:
        if e["key"] not in state:
            continue
        got = state[e["key"]]["accepted"]
        if state[e["key"]]["today"]["centre"] != [got["lon"], got["lat"]]:
            sys.exit(f"{e['id']}: the recent picture was cut for another window")
        mark = mark_of(e["key"], state[e["key"]])
        stays = drawn.get(e["id"]) == mark and whole(e["id"])
        pair = files_of(e["id"]) if stays else new_pictures(e["key"], got)
        verdict = gate.judge(*pair)
        if verdict == "shifted":
            refuse(e["key"], state.pop(e["key"]), pair)
            continue
        if not stays:
            made |= dict(zip(files_of(e["id"]), (picture.getvalue() for picture in pair), strict=True))
        if verdict == "unclear" and not noted(notes, e["id"], got["frame"], got["lon"], got["lat"], pair[1]):
            unclear.append(e["id"])
        if len(far := gate.stretched(*pair)) >= 2:
            stretched[e["id"]] = far
        now_drawn[e["id"]] = mark
    entries = [e for e in entries if e["key"] in state or e["key"] in game]
    unclear += unclear_games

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
    total = sum(len(made[p]) if p in made else p.stat().st_size for pid in now_drawn for p in files_of(pid))
    if total > BUDGET:
        # A lower quality would save the published pictures a second time and make each one worse.
        sys.exit(
            f"The pictures of the map would take {total / 1e6:.1f} MB, and the limit is {BUDGET / 1e6:.1f} MB. "
            "Take places out with data/atlas/skip.json, or raise BUDGET in publish.py. The site stays as it is."
        )
    # The new pictures reach the site together with their dates, so a stop never leaves one without the other.
    places = {mark["place"] for mark in now_drawn.values()}
    made[DATA / "candidates.json"] = common.candidates_file(candidate_rows(places, states))
    made[DATA / "drawn.json"] = common.drawn_file(now_drawn)
    made[SITE / "index.json"] = fo.json_line(index)
    fo.swap_in(made)
    for folder in SITE.iterdir():
        if folder.is_dir() and folder.name not in now_drawn:
            shutil.rmtree(WORK / "removed" / folder.name, ignore_errors=True)
            folder.rename(WORK / "removed" / folder.name)

    (DATA / "look.json").write_text(json.dumps(unclear, indent=0) + "\n")
    print("for a person to look at, no clear match:", len(unclear), flush=True)
    # Steep ground bends a picture too, so a person decides about these.
    (DATA / "stretched.json").write_text(json.dumps(stretched, indent=0) + "\n")
    print("for a person to look at, parts far off:", len(stretched), flush=True)
    # A copy that lacks the fit of a refused place keeps what the list says about it.
    refused = {cid: why for cid, why in read_json(DATA / "refusals.json", dict, {}).items() if cid not in states}
    refused |= {cid: row["reasons"] for cid, row in states.items() if row["reasons"] and not row.get("accepted")}
    (DATA / "refusals.json").write_text(json.dumps(dict(sorted(refused.items())), indent=0, ensure_ascii=False) + "\n")

    seen_path = WORK / "sheeted.json"
    seen = json.loads(seen_path.read_text()) if seen_path.exists() else {"ids": [], "sheets": 0}
    marks = {r["id"]: f"{r['id']} {r['photo']} {r['lon']}" for r in index if "game" not in r and r["id"] not in stay}
    new = [r for r in index if r["id"] in marks and marks[r["id"]] not in seen["ids"]]
    for start in range(0, len(new), 12):
        seen["sheets"] += 1
        path = WORK / "sheets" / f"sheet{seen['sheets']:03d}.jpg"
        print("sheet", draw_sheet([(r["id"], *files_of(r["id"])) for r in new[start : start + 12]], path))
    seen["ids"] += [marks[r["id"]] for r in new]
    seen_path.write_text(json.dumps(seen) + "\n")
    print(len(index), "entries,", len(index) - len(game), "beyond the game,", round(total / 1e6), "MB")
    print("Now run pipeline/web_sizes.py. It makes the small copies and the previews of these pictures.")


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--check"]):
        sys.exit("Usage: publish.py | publish.py --check")
    try:
        sys.exit(check() if sys.argv[1:] else main())
    except OSError as e:
        sys.exit(f"The run stopped, because a file is missing or damaged: {e}\npublish.py --check names the places.")
