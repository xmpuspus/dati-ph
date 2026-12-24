"""Cut a clear old photo for as many places as possible, with align.py and check.py.

One window per town, landmark and named spot. Each run takes the next candidates
that are still open, so a stopped run carries on. A candidate that fails on one
frame gets its next frame after every candidate had its first.

A second kind of run, "primed", takes the candidates that failed. The archive corners
are often kilometres off, in the same way for a whole strip. A place that passed tells
how far, so the search for a failed neighbour starts there.

Usage: build.py [how many] | build.py primed
"""

import concurrent.futures as cf
import json
import math
import multiprocessing
import sys
import time
from functools import lru_cache
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import align
import candidates as thumbs
import check
import common
import cv2
import fetch_open
import numpy as np
import register
import screen
from common import WORK
from frames import locate
from PIL import Image

FRAMES = json.loads((common.ROOT / "data" / "game" / "frames.json").read_text())
MAX_SCORE = 1.1  # thumbnails worse than this are solid cloud or black
TRIES = 3
NOW = {}  # per candidate: what happened in the current try
TAKEN = []  # centres of the accepted windows, in metres

align.WORK = WORK
fetch_open.OUT = WORK / "open"
align.PERIODS = [p for p in align.PERIODS if p["id"] == "1990"]
SHIFTS_KM = [(0, 0), (0, -4), (0, 4)]
MAX_FITS = 6  # fits per frame and candidate; more starting points rarely help and cost much
real_preview = align.preview


def preview(frame, url):
    """Add the plain film at the two ends to the edge that no window may touch."""
    joined, raw, paint, edge = real_preview(frame, url)
    edge = edge | screen.film_margin(raw)
    # The film edge along the top and bottom of the strip can cut into a window as a wedge.
    first, last = register.film_rows(raw.astype("f4"))
    edge[:first] = 1
    edge[last:] = 1
    return joined, raw, paint, edge


align.preview = lru_cache(maxsize=1)(preview)
real_solve = align.solve


def solve(ref, wide):
    """Keep how far the rough map was off, in km east and south."""
    found = real_solve(ref, wide)
    if found:
        m = found[0]
        NOW["off"] = (np.median(m[:, 2:4] - m[:, :2], axis=0) - align.MARGIN) / 100
    return found


align.solve = solve
real_reference, real_measured, real_windows, real_fit = align.reference, align.measured, align.windows, align.fit_photo


def reference(spot, period):
    """Use the 1990 picture, and the 2001 one only where 1990 has none."""
    got = real_reference(spot, period)
    if got is None:
        got = real_reference(spot, next(p for p in fetch_open.CONFIG["periods"] if p["id"] == "2001"))
    return got


def ground(spot, x, y):
    """Return the Landsat colour picture of the window centred on x, y."""
    t, _, _ = fetch_open.grid(spot)
    x0, y0 = round((x - t.c) / 10 - align.W / 2), round((t.f - y) / 10 - align.H / 2)
    for year in ("1990", "2001"):
        path = fetch_open.OUT / spot["id"] / f"{year}.png"
        if path.exists():
            return np.asarray(Image.open(path).convert("RGB").crop((x0, y0, x0 + align.W, y0 + align.H)))
    return None


def measured(crop, spot, x, y):
    """Refuse a crowded, cloudy or watery window before align.py accepts it."""
    NOW["windows"] += 1
    fail = {"blocks": 0, "offset_m": None, "dx_m": None, "dy_m": None, "lon": 0, "lat": 0}
    if common.crowded((x, y), TAKEN):
        NOW["why"].add("overlaps an accepted place")
        return fail
    got = real_measured(crop, spot, x, y)
    if not check.passes(got):
        NOW["why"].add("position check")
        return got
    ref = ground(spot, x, y)
    land, cloud = screen.land_share(ref), screen.cloud_share(crop, ref)
    if land < screen.MIN_LAND:
        NOW["why"].add("little land")
        return fail
    if cloud > screen.MAX_CLOUD:
        NOW["why"].add("cloud")
        return fail
    NOW["land"], NOW["cloud"] = round(land, 2), round(cloud, 2)
    return got


def windows(seen, near, limit=4):
    found = real_windows(seen, near, limit)
    if not found:
        NOW["why"].add("black film edge")
    return found


def fit_photo(*args):
    """Stop trying other starting points once the place is found and refused."""
    NOW["fits"] += 1
    NOW["shift"] = args[6]
    if NOW["fits"] > MAX_FITS or NOW["why"] & {"cloud", "little land", "overlaps an accepted place"}:
        return "refused"
    return real_fit(*args)


align.reference, align.measured, align.windows, align.fit_photo = reference, measured, windows, fit_photo


def candidates():
    """List every place that some frame covers, with its three best frames."""
    path = WORK / "candidates.json"
    if path.exists():
        return common.candidates()
    thumbs.THUMBS.mkdir(parents=True, exist_ok=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    small = {}
    for frame, row in FRAMES.items():
        small[frame] = thumbs.thumb((frame, row))[1]
    # The middle of a town's area can be a forest, so an "area" is only for the search on the site.
    points = [(n, p, lat, lon) for n, p, kind, lat, lon in common.places() if kind != "area"]
    for line in (common.ROOT / "pipeline" / "game" / "spots.txt").read_text().split():
        name, lon, lat = line.split("|")
        points.append((name.replace("_", " "), "spot", float(lat), float(lon)))
    wide = {f for f, r in FRAMES.items() if np.ptp(np.array(r["corners"])[:, 0]) > align.MAX_DEG}
    out, used = {}, set()
    for name, province, lat, lon in points:
        found = []
        for frame, row in FRAMES.items():
            if frame in wide or small[frame] is None:
                continue
            u, v = locate(row["corners"], lon, lat)
            if not (0.03 < u < 0.97 and 0.08 < v < 0.92):
                continue
            if np.ptp(np.array(row["corners"])[:, 0]) > align.WIDE_DEG:
                u = (np.arctan((2 * u - 1) * np.tan(align.SCAN)) / align.SCAN + 1) / 2
            score = thumbs.score(small[frame], u, v) + 0.6 * abs(v - 0.5)
            if score < MAX_SCORE:
                found.append((round(float(score), 3), frame))
        key = (round(lon, 2), round(lat, 2))
        if not found or key in used:
            continue
        used.add(key)
        cid = base = common.slug(f"{name} {province}")
        while cid in out:
            cid = f"{base}-{len(out)}"
        out[cid] = {"lon": lon, "lat": lat, "frames": [f for _, f in sorted(found)[:TRIES]], "score": min(found)[0]}
    if not out:
        sys.exit("no candidates: no thumbnail could be read, so nothing is saved")
    path.write_text(json.dumps(out, indent=1) + "\n")
    return common.candidates()


def taken_centres(cands):
    centres = [common.metres(s["lon"], s["lat"]) for s in common.game_scenes()]
    for cid in cands:
        got = common.state(cid).get("accepted")
        if got:
            centres.append(common.metres(got["lon"], got["lat"]))
    return centres


def start_worker():
    cv2.setNumThreads(1)
    align.TOKEN["sas"] = fetch_open.get_json(fetch_open.SAS)["token"]


def on_frame(job):
    """Try every candidate of one frame, so that the preview is read once."""
    frame, items, taken = job
    TAKEN[:] = taken
    out = []
    for cid, c in items:
        row = common.state(cid)
        spot = {"id": cid, "lon": c["lon"], "lat": c["lat"]}
        NOW.clear()
        NOW.update(why=set(), windows=0, fits=0)
        align.SHIFTS_KM = [tuple(c["prior"])] if "prior" in c else SHIFTS_KM
        if common.crowded(common.metres(c["lon"], c["lat"]), TAKEN):
            row["reasons"] = ["overlaps an accepted place"]
            row["closed"] = True
            common.save_state(cid, row)
            out.append((cid, "overlaps"))
            continue
        try:
            got = align.attempt(spot, frame, FRAMES[frame])
        except Exception as e:  # noqa: BLE001 -- one bad scene or download must not stop the batch
            out.append((cid, f"not read, tries again: {type(e).__name__}: {e}"))
            continue
        if "prior" in c:
            row["primed"] = True
        else:
            row["tried"].append(frame)
        if isinstance(got, dict):
            shift = [round(float(a + b), 2) for a, b in zip(NOW["shift"], NOW["off"], strict=True)]
            got.update(land=NOW.get("land"), cloud=NOW.get("cloud"), shift_km=shift)
            centre = common.metres(got["lon"], got["lat"])
            if common.crowded(centre, TAKEN):
                row["reasons"].append("overlaps an accepted place")
            else:
                TAKEN.append(centre)
                row["accepted"], row["order"] = got, time.time()
        else:
            why = next(
                (w for w in ("cloud", "little land", "overlaps an accepted place", "position check") if w in NOW["why"]),
                "black film edge" if "black film edge" in NOW["why"] else "no match",
            )
            row["reasons"].append(why)
        common.save_state(cid, row)
        out.append((cid, "ok" if "accepted" in row else row["reasons"][-1]))
    return out


def open_ones(cands, taken):
    out = []
    for cid, c in cands.items():
        row = common.state(cid)
        if row.get("accepted") or row.get("closed") or len(row["tried"]) >= len(c["frames"]):
            continue
        if not common.crowded(common.metres(c["lon"], c["lat"]), taken):
            out.append((len(row["tried"]), c["score"], cid))
    return [cid for _, _, cid in sorted(out)]


def priors(cands):
    """Give each failed candidate the shift of the nearest place that passed on the same pass."""
    passed = []
    for cid in cands:
        got = common.state(cid).get("accepted")
        if got and "shift_km" in got:
            passed.append((got["frame"], common.metres(got["lon"], got["lat"]), got["shift_km"]))
    taken = taken_centres(cands)
    out = []
    for cid, c in cands.items():
        row = common.state(cid)
        if row.get("accepted") or row.get("closed") or row.get("primed"):
            continue
        if not {"no match", "position check"} & set(row["reasons"]):
            continue
        centre = common.metres(c["lon"], c["lat"])
        if common.crowded(centre, taken):
            continue
        near = []
        for frame in c["frames"]:
            for other, at, shift in passed:
                # The same strip counts first, then the strips of the same camera on the same pass.
                if other[:-3] == frame[:-3] and math.dist(at, centre) < 60_000:
                    near.append((other != frame, math.dist(at, centre), frame, shift))
        if near:
            _, _, frame, shift = min(near)
            out.append((frame, cid, {**c, "prior": shift}))
    return out


def main():
    primed = sys.argv[1:] == ["primed"]
    want = 0 if primed else int(sys.argv[1]) if len(sys.argv) > 1 else 200
    for d in (WORK / "state", WORK / "cut", WORK / "open", common.ROOT / "data" / "game" / "raw"):
        d.mkdir(parents=True, exist_ok=True)
    cands = candidates()
    taken = taken_centres(cands)
    todo = open_ones(cands, taken)
    print(len(cands), "candidates,", len(todo), "still open,", len(taken), "accepted or in the game", flush=True)
    jobs = {}
    for cid in todo[:want]:
        frame = cands[cid]["frames"][len(common.state(cid)["tried"])]
        jobs.setdefault(frame, []).append((cid, cands[cid]))
    if primed:
        for frame, cid, c in priors(cands):
            jobs.setdefault(frame, []).append((cid, c))
        print(sum(map(len, jobs.values())), "failed candidates have a neighbour that passed", flush=True)
    align.TOKEN["sas"] = fetch_open.get_json(fetch_open.SAS)["token"]

    def fetch_preview(frame):
        try:
            align.preview.__wrapped__(frame, FRAMES[frame]["preview"])
        except Exception as e:  # noqa: BLE001 -- the worker tries the download again
            print("preview failed", frame, e, flush=True)

    def fetch_ref(item):
        cid, c = item
        try:
            reference({"id": cid, "lon": c["lon"], "lat": c["lat"]}, align.PERIODS[0])
        except Exception as e:  # noqa: BLE001 -- the worker tries the picture again
            print("no Landsat yet", cid, type(e).__name__, flush=True)

    missing = [f for f in jobs if not (common.ROOT / "data" / "game" / "raw" / f"{f}.jpg").exists()]
    with cf.ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch_preview, missing))
    with cf.ThreadPoolExecutor(8) as pool:
        list(pool.map(fetch_ref, [item for items in jobs.values() for item in items]))
    print("downloads done", flush=True)
    work = sorted(jobs.items(), key=lambda kv: -len(kv[1]))
    context = multiprocessing.get_context("spawn")
    done = 0
    with cf.ProcessPoolExecutor(5, mp_context=context, initializer=start_worker) as pool:
        futures = [pool.submit(on_frame, (f, items, taken)) for f, items in work]
        for future in cf.as_completed(futures):
            for cid, what in future.result():
                done += 1
                print(done, cid, what, flush=True)


if __name__ == "__main__":
    main()
