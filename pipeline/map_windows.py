"""Cut windows of 12 by 9 km for the map page from the wide mosaics.

map_places.json lists places that line up well but show too little change for a story.
Each gives up to two windows around a town. The story places give a window only for a
town that the map lacks. Every window passes the tests of pipeline/atlas and
pipeline/game/check.py. Nothing here writes to the site: the result goes to
tmp/handover, in the formats of pipeline/atlas.

Usage: map_windows.py [place ...]
"""

import concurrent.futures as cf
import json
import math
import shutil
import sys
import tempfile
import time
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parent / f) for f in ("game", "atlas")]

import check
import common
import cv2
import fetch_open as fo
import gate
import get_spy
import merge
import numpy as np
import register
import screen
import tone
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = fo.ROOT / "tmp" / "handover"
INFO = json.loads((fo.ROOT / "data" / "game" / "frames.json").read_text())
W, H = 1200, 900
EDGE_M = 500  # a town this close to the side of a window does not count
PER_PLACE = 2
MAX_OVERLAP = 0.4  # stricter than pipeline/atlas, because these windows only fill gaps
LOOK_AT = 8  # options that get the slow tests


def crowded(centre, taken):
    return any(common.overlap(centre, other) > MAX_OVERLAP for other in taken)


def cut_out(picture, x, y):
    return picture[y - H // 2 : y + H // 2, x - W // 2 : x + W // 2]


def options(place, base, seen, ref, towns, taken, known, only_new):
    """List the windows that hold a town, are clear, and keep off the taken ones. The best comes first."""
    t, w, h = fo.grid(place)
    found = []
    for y in range(H // 2, h - H // 2 + 1, 30):
        for x in range(W // 2, w - W // 2 + 1, 40):
            centre = (t.c + x * t.a, t.f + y * t.e)
            near = [(math.dist(at, centre), row[0], row[1]) for row, at in towns if common.inside(centre, at, EDGE_M)]
            new = [n for _, n, p in near if (n, p) not in known]
            if not near or (only_new and not new) or crowded(centre, taken) or not cut_out(seen, x, y).all():
                continue
            cut, ground = cut_out(base, x, y), cut_out(ref, x, y)
            cloud, land = screen.cloud_share(cut, ground), screen.land_share(ground)
            if cloud > screen.MAX_CLOUD or land < screen.MIN_LAND:
                continue
            score = min(len(new), 3) - 4 * cloud - min(near)[0] / 6000
            found.append({"x": x, "y": y, "score": score, "cloud": round(cloud, 2), "land": round(land, 2), "new": new})
    return sorted(found, key=lambda o: -o["score"])


def spread_out(found, limit=LOOK_AT):
    """Keep the best options that differ enough to be worth a slow test."""
    kept = []
    for o in found:
        if all(abs(o["x"] - k["x"]) + abs(o["y"] - k["y"]) >= 200 for k in kept):
            kept.append(o)
    return kept[:limit]


def hazy(cut, ref):
    """Apply the haze limits of pipeline/atlas/publish.py."""
    out = np.asarray(tone.tone(cut, ref), "f4")
    ground = tone.ground_mask(cut, ref)
    spread = float(np.percentile(out[ground], 90) - np.percentile(out[ground], 10))
    detail = tone.detail(cut, ref)
    return detail < screen.MIN_DETAIL and spread < screen.MIN_SPREAD, round(detail, 2), round(spread)


def same_ground(cut, ref, now):
    """Compare the old and the recent picture as the site would show them."""
    with tempfile.TemporaryDirectory() as folder:
        paths = [Path(folder) / f"{n}.webp" for n in ("then", "now")]
        tone.tone(cut, ref).save(paths[0], quality=70)
        Image.fromarray(now).save(paths[1], quality=70)
        return gate.judge(*paths)


def lon_lat(place, x, y):
    t, _, _ = fo.grid(place)
    lon, lat = register.transform(fo.CONFIG["crs"], "EPSG:4326", [t.c + x * t.a], [t.f + y * t.e])
    return round(lon[0], 5), round(lat[0], 5)


def row(place, key, option, got, reports, date):
    """Write one window in the formats of tmp/atlas."""
    lon, lat = lon_lat(place, option["x"], option["y"])
    used = [r for r in reports if r["share"] >= 0.05]
    main = used[0] if used[0]["share"] >= 0.5 else max(used, key=lambda r: r["share"])
    accepted = {
        "spot": key,
        "frame": main["frame"],
        "frames": [r["frame"] for r in used],
        "date": date,
        "lon": lon,
        "lat": lat,
        "error_m": main["median_error_m"],
        "p90_m": main["p90_error_m"],
        "matches": main["fine_matches"],
        "offset_m": got["offset_m"],
        "blocks": got["blocks"],
        "land": option["land"],
        "cloud": option["cloud"],
    }
    frames = [r["frame"] for r in reports]
    return {
        "key": key,
        "candidate": {"lon": place["lon"], "lat": place["lat"], "frames": frames, "score": 0},
        "state": {"tried": frames, "reasons": [], "accepted": accepted},
        "replaces": None,
        "note": f"new on the map: {', '.join(option['new'])}" if option["new"] else "",
    }


def prepare(place):
    """Fetch the open pictures and fit the strips that are not on disk yet."""
    for period in fo.CONFIG["periods"]:
        if not (fo.OUT / place["id"] / f"{period['id']}.png").exists():
            token = fo.get_json(fo.SAS)["token"] if period["source"] == "landsat" else None
            fo.build(place, period, token)
    for frame in place["frames"]:
        get_spy.get((frame, INFO[frame]))
        if not (register.ALIGNED / place["id"] / f"{frame}.json").exists():
            register.run(place, frame)


def windows_of(job):
    """Return the tested windows of one place, best first, with their pictures."""
    place, towns, taken, known, only_new = job
    cv2.setNumThreads(1)
    register.corners = lambda frame: np.array(INFO[frame]["corners"], "f8")
    merge.META, merge.FRAMES = INFO, {place["id"]: place["frames"]}
    prepare(place)
    base, seen, used = merge.merge(place["id"])
    base = np.clip(np.round(base), 5, 255).astype("u1")
    colour = {p: Image.open(fo.OUT / place["id"] / f"{p}.png").convert("RGB") for p in ("1990", "now")}
    ref, now = np.asarray(colour["1990"]), np.asarray(colour["now"])
    shown = [register.load_strip(register.ALIGNED / place["id"], r["frame"])[1] for r in used]
    # A person refused these windows by eye, so look for another part of the place.
    taken = taken + [common.metres(*centre) for centre in place.get("refused", [])]
    good, why = [], []
    for o in spread_out(options(place, base, seen, ref, towns, taken, known, only_new)):
        cut, ground = cut_out(base, o["x"], o["y"]), cut_out(ref, o["x"], o["y"])
        bad, o["detail"], o["spread"] = hazy(cut, ground)
        lon, lat = lon_lat(place, o["x"], o["y"])
        got = check.measure(cut, place, lon, lat)
        verdict = same_ground(cut, ground, cut_out(now, o["x"], o["y"]))
        if bad or not check.passes(got) or verdict != "same":
            why.append("haze" if bad else "position check" if not check.passes(got) else f"old and recent: {verdict}")
            continue
        reports = [{**r, "share": float(cut_out(s, o["x"], o["y"]).mean())} for r, s in zip(used, shown, strict=True)]
        good.append((o, got, reports, INFO[used[0]["frame"]]["date"], cut))
    return place, good, why


def choose(place, tested, taken, had, only_new):
    """Take up to two of the tested windows, and note their centres in taken.

    The second one must add a town. For a story place, the first one must too.
    """
    t, _, _ = fo.grid(place)
    kept = []
    for window in tested:
        o = window[0]
        centre = (t.c + o["x"] * t.a, t.f + o["y"] * t.e)
        o["new"] = [n for n in o["new"] if n not in had]
        if len(kept) < PER_PLACE and not crowded(centre, taken) and (o["new"] or not (kept or only_new)):
            taken.append(centre)
            had = had | set(o["new"])
            kept.append(window)
    return kept


def covered(entries, waiting, towns):
    """Return the centres and the towns of the places on the map and of those that wait to be published."""
    centres = [common.metres(e["lon"], e["lat"]) for e in [*entries, *waiting]]
    names = {(e["name"], e["province"]) for e in entries} | {(a["name"], a["province"]) for e in entries for a in e["also"]}
    for centre in centres[len(entries) :]:
        names |= {(row[0], row[1]) for row, at in towns if common.inside(centre, at, EDGE_M)}
    return centres, names


def accepted_places():
    """Read what pipeline/atlas has accepted so far, published or not."""
    rows = [json.loads(p.read_text()) for p in (common.WORK / "state").glob("*.json")]
    return [r["accepted"] for r in rows if r.get("accepted")]


def main():
    want = set(sys.argv[1:])
    saved = json.loads((HERE / "map_places.json").read_text())
    listed, no = saved["places"], saved["refused_in_story_places"]
    stories = [{**p, "frames": merge.FRAMES[p["id"]], "refused": no.get(p["id"], [])} for p in fo.CONFIG["places"]]
    entries = json.loads((common.SITE / "index.json").read_text())
    towns = [s for s in common.placed(common.places()) if s[0][2] == "town"]
    taken, known = covered(entries, accepted_places(), towns)
    jobs = [(p, towns, taken, known, False) for p in listed] + [(p, towns, taken, known, True) for p in stories]
    jobs = [j for j in jobs if not want or j[0]["id"] in want]
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    rows = []
    with cf.ProcessPoolExecutor(5) as pool:
        for (place, good, why), job in zip(pool.map(windows_of, jobs), jobs, strict=True):
            kept = choose(place, good, taken, {n for r in rows for n in r["new"]}, job[4])
            for i, (o, got, reports, date, cut) in enumerate(kept, 1):
                key = f"mosaic-{place['id']}-{i}"
                (OUT / key).mkdir()
                Image.fromarray(cut).save(OUT / key / "cut.png")
                for period in ("1990", "2001"):
                    shutil.copy(fo.OUT / place["id"] / f"{period}.png", OUT / key)
                one = row(place, key, o, got, reports, date)
                one["state"]["order"] = time.time()
                rows.append({**one, "new": o["new"], "detail": o["detail"], "spread": o["spread"]})
            print(place["id"], len(kept), "windows", "| failed:", ", ".join(sorted(set(why))) or "none", flush=True)
    (OUT / "handover.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False) + "\n")
    print(len(rows), "windows,", sum(len(r["new"]) for r in rows), "towns that the map lacked")


if __name__ == "__main__":
    main()
