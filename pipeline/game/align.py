"""Line up each candidate spot with an open Landsat picture and cut the scene.

The method is the one in pipeline/register.py, with the spot itself as the centre
of the picture grid. So the cut scene is centred on a known point, and the error
is measured on matches that the fit did not use.

Usage: align.py [spot ...]
"""

import concurrent.futures as cf
import json
import sys
import threading
import urllib.request
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch_open
import register

GAME = register.ROOT / "data" / "game"
WORK = register.ROOT / "tmp" / "game"
register.SPY = GAME / "raw"
fetch_open.OUT = GAME / "open"
fetch_open.TRIES = 8
W, H = 1200, 900
MARGIN = register.MARGIN
PERIODS = [p for p in fetch_open.CONFIG["periods"] if p["id"] in ("1990", "2001")]
USGS = threading.Semaphore(4)
LOCKS: dict[str, threading.Lock] = {}
TOKEN = {}


def preview(frame, url):
    path = GAME / "raw" / f"{frame}.jpg"
    with LOCKS.setdefault(frame, threading.Lock()), USGS:
        if not path.exists():
            req = urllib.request.Request(url, headers={"User-Agent": "dati-ph/0.1"})
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
            path.with_suffix(".part").write_bytes(data)
            path.with_suffix(".part").rename(path)
    raw = np.asarray(Image.open(path).convert("L"))[: register.FRAME_ROWS]
    return register.load_photo(frame), raw, film_edge(raw)


def reference(spot, period):
    path = fetch_open.OUT / spot["id"] / f"{period['id']}.png"
    if not path.exists():
        fetch_open.build(spot, period, TOKEN["sas"])
    return np.asarray(Image.open(path).convert("L")) if path.exists() else None


def rough_map(corners, spot, size):
    w, h = size
    t, gw, gh = fetch_open.grid(spot)
    c = np.array(corners, "f8")
    xs, ys = register.transform("EPSG:4326", fetch_open.CONFIG["crs"], c[:, 0], c[:, 1])
    dst = np.column_stack([(np.array(xs) - t.c) / t.a + MARGIN, (np.array(ys) - t.f) / t.e + MARGIN]).astype("f4")
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], "f4")
    return cv2.getPerspectiveTransform(dst, src), (gw + 2 * MARGIN, gh + 2 * MARGIN)


def solve(ref, wide):
    """Coarse affine, then two finer passes, as register.run does."""
    flat, match = register.flatten, register.match
    rs, ws = (cv2.resize(a, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA) for a in (ref, wide))
    q = MARGIN / 4
    m = match(flat(rs, 14), flat(ws, 14), lambda x, y: (x + q, y + q), 34, 125, 14, 0.3)
    if len(m) < 12:
        return None
    a, keep = cv2.estimateAffine2D(m[:, :2].astype("f4"), m[:, 2:4].astype("f4"), ransacReprojThreshold=5, maxIters=20000)
    if a is None or keep.sum() < 8:
        return None
    fine_ref, fine_wide = flat(ref, 30), flat(wide, 30)

    def guess(x, y):
        return tuple(a[i, 0] * x + a[i, 1] * y + a[i, 2] * 4 for i in (0, 1))

    m = match(fine_ref, fine_wide, guess, 48, 45, 40, 0.32)
    m, k = register.agree(m, 2, 40, 9)
    if not len(m):
        return None
    near = lambda x, y: tuple((register.terms(x, y, 2) @ k).tolist())
    m = match(fine_ref, fine_wide, near, 32, 14, 26, 0.36)
    m, k3 = register.agree(m, 3, 12, 5)
    return (m, k3) if len(m) >= 30 else None


def best_window(seen, near):
    """Pick the window with no black pixel, close to the centre and well matched."""
    black = cv2.integral((~seen).astype("u1"))
    good = cv2.integral(near.astype("u1"))
    best = None
    for y in range(0, seen.shape[0] - H + 1, 40):
        for x in range(0, seen.shape[1] - W + 1, 40):
            box = lambda s, x=x, y=y: s[y + H, x + W] - s[y, x + W] - s[y + H, x] + s[y, x]
            if box(black):
                continue
            share = float(box(good)) / (W * H)
            value = share - 0.00025 * (abs(x - 320) + abs(y - 240))
            if best is None or value > best[0]:
                best = (value, share, x, y)
    return best


def film_edge(photo):
    """Mark the flat black film around the exposed picture."""
    dark = (cv2.GaussianBlur(photo, (0, 0), 3) < 24).astype("u1")
    _, labels, stats, _ = cv2.connectedComponentsWithStats(dark)
    h, w = photo.shape
    edge = [
        i
        for i, (x, y, bw, bh, area) in enumerate(stats)
        if i and area > 20000 and (x == 0 or y == 0 or x + bw == w or y + bh == h)
    ]
    return np.isin(labels, edge).astype("u1")


def deseam(photo):
    """Even out the tone steps of the scanner joins, without any drift along the strip.

    The wide frames need this. register.load_photo adds up the steps, so on those
    frames it drifts far enough to spoil the match.
    """
    a = photo.astype("f4")
    body = a[60:-60]
    jump = np.zeros(a.shape[1], "f4")
    jump[3:-3] = np.median(body[:, 6:] - body[:, :-6], axis=0)
    step = np.zeros(a.shape[1], "f4")
    left = np.abs(jump)
    while left.max() > 2.5:
        x = int(left.argmax())
        step[x:] -= jump[x]
        left[max(0, x - 12) : x + 13] = 0
    wide = cv2.blur(step[None], (1201, 1), borderType=cv2.BORDER_REPLICATE)[0]
    return np.clip(a + step - wide, 0, 255).astype("u1")


def attempt(spot, frame, row):
    """Try the preview with its scanner joins removed, then as it came."""
    joined, raw, edge = preview(frame, row["preview"])
    got = fit_photo(spot, frame, row, joined, joined, edge)
    return got if isinstance(got, dict) else fit_photo(spot, frame, row, raw, deseam(raw), edge)


def fit_photo(spot, frame, row, photo, paint, edge):
    h, size = rough_map(row["corners"], spot, (photo.shape[1], photo.shape[0]))
    wide = cv2.warpPerspective(photo, h, size, flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP)
    found = None
    for period in PERIODS:
        ref = reference(spot, period)
        found = solve(ref, wide) if ref is not None else None
        if found:
            break
    if not found:
        return "no match"
    m, k = found
    err = register.held_out_error(m, 3) * fetch_open.CONFIG["pixel_m"]
    gw, gh = fetch_open.CONFIG["width"], fetch_open.CONFIG["height"]
    yy, xx = np.mgrid[0:gh, 0:gw]
    pos = register.terms(xx, yy, 3) @ k
    one = np.concatenate([pos, np.ones((*pos.shape[:2], 1))], -1) @ h.T
    sx, sy = (one[..., 0] / one[..., 2]).astype("f4"), (one[..., 1] / one[..., 2]).astype("f4")
    out = cv2.remap(paint, sx, sy, cv2.INTER_CUBIC, borderValue=0)
    seen = (sx > 8) & (sy > 24) & (sx < photo.shape[1] - 9) & (sy < photo.shape[0] - 10) & (out > 4)
    seen &= cv2.remap(edge, sx, sy, cv2.INTER_NEAREST) == 0
    seen = cv2.morphologyEx(seen.astype("u1"), cv2.MORPH_CLOSE, np.ones((9, 9), "u1")).astype(bool)
    near = np.zeros((gh, gw), "u1")
    for x, y in m[:, :2].astype(int):
        cv2.circle(near, (int(x), int(y)), 150, 1, -1)
    window = best_window(seen, near.astype(bool))
    if not window:
        return "black edge"
    _, share, x0, y0 = window
    median = float(np.median(err))
    if median > 80 or share < 0.25:
        return f"weak fit ({median:.0f} m, {share:.2f} matched)"
    t, _, _ = fetch_open.grid(spot)
    px, py = t * (x0 + W / 2, y0 + H / 2)
    lon, lat = register.transform(fetch_open.CONFIG["crs"], "EPSG:4326", [px], [py])
    crop = out[y0 : y0 + H, x0 : x0 + W]
    Image.fromarray(crop).save(WORK / "cut" / f"{spot['id']}.png")
    return {
        "spot": spot["id"],
        "frame": frame,
        "date": row["date"],
        "lon": round(lon[0], 5),
        "lat": round(lat[0], 5),
        "error_m": round(median, 1),
        "p90_m": round(float(np.percentile(err, 90)), 1),
        "matched_share": round(share, 2),
        "matches": len(m),
        "bright": round(float((crop > 215).mean()), 3),
        "contrast": round(float(np.percentile(crop, 98) - np.percentile(crop, 2)), 1),
    }


def work(item):
    name, c, frames = item
    done = WORK / "fit" / f"{name}.json"
    if done.exists():
        return name, "have"
    spot = {"id": name, "lon": c["lon"], "lat": c["lat"]}
    skip = json.loads((Path(__file__).with_name("skip.json")).read_text()).get(name, [])
    ranked = [f for _, f in c["frames"] if f not in skip]
    why = []
    unread = False
    for frame in ranked[:3]:
        try:
            got = attempt(spot, frame, frames[frame])
        except Exception as e:  # noqa: BLE001 -- one bad download or scene must not stop the batch
            got = f"{type(e).__name__}: {e}"
            unread = True
        if isinstance(got, dict):
            done.write_text(json.dumps(got) + "\n")
            return name, f"ok {got['error_m']} m"
        why.append(f"{frame} {got}")
    if unread:
        return name, f"not read, so the next run tries again: {'; '.join(why)}"
    done.write_text(json.dumps({"spot": name, "failed": why}) + "\n")
    return name, "failed"


def main():
    frames = json.loads((GAME / "frames.json").read_text())
    cands = json.loads((GAME / "candidates.json").read_text())
    want = sys.argv[1:] or [n for n, c in cands.items() if c["frames"][0][0] < 0.9]
    for d in (WORK / "cut", WORK / "fit", GAME / "raw"):
        d.mkdir(parents=True, exist_ok=True)
    TOKEN["sas"] = fetch_open.get_json(fetch_open.SAS)["token"]
    cv2.setNumThreads(2)
    with cf.ThreadPoolExecutor(6) as pool:
        jobs = [pool.submit(work, (n, cands[n], frames)) for n in want]
        for i, job in enumerate(cf.as_completed(jobs), 1):
            print(i, len(jobs), *job.result(), flush=True)


if __name__ == "__main__":
    main()
