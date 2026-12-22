"""Line up each candidate spot with an open Landsat picture and cut the scene.

The method is the one in pipeline/register.py, with the spot itself as the centre
of the picture grid. So the cut scene is centred on a known point, and the error
is measured on matches that the fit did not use. A fit counts only when the cut
scene also passes check.py, which searches again from the stated coordinates.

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
import check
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
WIDE_DEG = 2  # frames wider than this need the model of the swinging camera
SCAN = np.radians(30)  # half the swing across one wide preview, fitted to scenes that pass the check
SHIFTS_KM = [(0, 0), (0, -4), (0, 4), (-5, 0), (5, 0), (-5, -5), (5, 5), (5, -5), (-5, 5), (0, -8), (0, 8), (-10, 0), (10, 0)]
MIN_CONTRAST = 30
MAX_DEG = 5  # the 600 km mapping frames have blank previews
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


def ground_share(corners, lon, lat):
    """Return the share u across and v down the frame of each ground point, by Newton steps."""
    nw, ne, se, sw = np.array(corners, "f8")

    def at(u, v):
        return (1 - v) * ((1 - u) * nw[:, None] + u * ne[:, None]) + v * ((1 - u) * sw[:, None] + u * se[:, None])

    u, v = np.full(lon.shape, 0.5), np.full(lon.shape, 0.5)
    goal = np.stack([lon, lat])
    for _ in range(8):
        here = at(u, v)
        du, dv = (at(u + 1e-4, v) - here) / 1e-4, (at(u, v + 1e-4) - here) / 1e-4
        miss = goal - here
        det = du[0] * dv[1] - dv[0] * du[1]
        u, v = u + (dv[1] * miss[0] - dv[0] * miss[1]) / det, v + (du[0] * miss[1] - du[1] * miss[0]) / det
    return u, v


def rough_map(corners, spot, size, shift=(0, 0)):
    """Return the rough photo pixel of each pixel of the wide grid, as two maps.

    A narrow frame is close to a flat view of its four corners. A wide frame covers
    about 340 km, and the camera swung across it, so the ground is squeezed toward
    both ends.
    """
    w, h = size
    t, gw, gh = fetch_open.grid(spot)
    # Shift the grid to move where the search starts, in km east and south.
    t = t * t.translation(shift[0] * 100, shift[1] * 100)
    out_w, out_h = gw + 2 * MARGIN, gh + 2 * MARGIN
    c = np.array(corners, "f8")
    if c[:, 0].max() - c[:, 0].min() < WIDE_DEG:
        xs, ys = register.transform("EPSG:4326", fetch_open.CONFIG["crs"], c[:, 0], c[:, 1])
        dst = np.column_stack([(np.array(xs) - t.c) / t.a + MARGIN, (np.array(ys) - t.f) / t.e + MARGIN]).astype("f4")
        src = np.array([[0, 0], [w, 0], [w, h], [0, h]], "f4")
        m = cv2.getPerspectiveTransform(dst, src)
        xx, yy = np.meshgrid(np.arange(out_w, dtype="f4"), np.arange(out_h, dtype="f4"))
        d = m[2, 0] * xx + m[2, 1] * yy + m[2, 2]
        return (
            ((m[0, 0] * xx + m[0, 1] * yy + m[0, 2]) / d).astype("f4"),
            ((m[1, 0] * xx + m[1, 1] * yy + m[1, 2]) / d).astype("f4"),
        )
    n = 65
    gx, gy = np.meshgrid(np.linspace(0, out_w - 1, n), np.linspace(0, out_h - 1, n))
    lon, lat = register.transform(
        fetch_open.CONFIG["crs"], "EPSG:4326", (t.c + (gx - MARGIN) * t.a).ravel(), (t.f + (gy - MARGIN) * t.e).ravel()
    )
    u, v = ground_share(corners, np.array(lon), np.array(lat))
    theta = np.arctan((2 * u - 1) * np.tan(SCAN))
    sx = ((theta / SCAN + 1) / 2 * w).reshape(n, n).astype("f4")
    # The film holds less ground top to bottom than the corners say, most of all mid swing.
    sy = ((0.5 + (v - 0.5) * 1.36 * np.cos(theta)) * h).reshape(n, n).astype("f4")
    ix = np.tile(np.linspace(0, n - 1, out_w, dtype="f4"), (out_h, 1))
    iy = np.tile(np.linspace(0, n - 1, out_h, dtype="f4")[:, None], (1, out_w))
    return cv2.remap(sx, ix, iy, cv2.INTER_LINEAR), cv2.remap(sy, ix, iy, cv2.INTER_LINEAR)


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


def windows(seen, near, limit=15):
    """List windows with no black pixel, well matched and near the centre first."""
    black = cv2.integral((~seen).astype("u1"))
    good = cv2.integral(near.astype("u1"))
    found = []
    for y in range(0, seen.shape[0] - H + 1, 40):
        for x in range(0, seen.shape[1] - W + 1, 40):
            box = lambda s, x=x, y=y: s[y + H, x + W] - s[y, x + W] - s[y + H, x] + s[y, x]
            if box(black):
                continue
            share = float(box(good)) / (W * H)
            found.append((share - 0.00025 * (abs(x - 320) + abs(y - 240)), share, x, y))
    picked = []
    for _, share, x, y in sorted(found, reverse=True):
        if all(abs(x - a) + abs(y - b) >= 120 for _, a, b in picked):
            picked.append((share, x, y))
    return picked[:limit]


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
    """Try the preview with its scanner joins removed, then as it came.

    The corners can be further off than the first search reaches, so later rounds
    start the search a few kilometres to each side. The check guards every round.
    """
    joined, raw, edge = preview(frame, row["preview"])
    plain = None
    first = None
    for shift in SHIFTS_KM:
        got = fit_photo(spot, frame, row, joined, joined, edge, shift)
        if not isinstance(got, dict):
            plain = deseam(raw) if plain is None else plain
            got = fit_photo(spot, frame, row, raw, plain, edge, shift)
        if isinstance(got, dict):
            return got
        first = first or got
    return first


def fit_photo(spot, frame, row, photo, paint, edge, shift):
    mx, my = rough_map(row["corners"], spot, (photo.shape[1], photo.shape[0]), shift)
    wide = cv2.remap(photo, mx, my, cv2.INTER_LINEAR, borderValue=0)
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
    px, py = pos[..., 0].astype("f4"), pos[..., 1].astype("f4")
    sx, sy = (cv2.remap(a, px, py, cv2.INTER_LINEAR, borderValue=-1) for a in (mx, my))
    out = cv2.remap(paint, sx, sy, cv2.INTER_CUBIC, borderValue=0)
    seen = (sx > 8) & (sy > 24) & (sx < photo.shape[1] - 9) & (sy < photo.shape[0] - 10) & (out > 4)
    seen &= cv2.remap(edge, sx, sy, cv2.INTER_NEAREST) == 0
    seen = cv2.morphologyEx(seen.astype("u1"), cv2.MORPH_CLOSE, np.ones((9, 9), "u1")).astype(bool)
    near = np.zeros((gh, gw), "u1")
    for x, y in m[:, :2].astype(int):
        cv2.circle(near, (int(x), int(y)), 150, 1, -1)
    median = float(np.median(err))
    t, _, _ = fetch_open.grid(spot)
    tried, got = [], None
    for share, x0, y0 in windows(seen, near.astype(bool)):
        if median > 80 or share < 0.25:
            break
        crop = out[y0 : y0 + H, x0 : x0 + W]
        if np.percentile(crop, 98) - np.percentile(crop, 2) < MIN_CONTRAST:
            continue  # a washed out cut can still pass the check, but shows a player nothing
        x, y = t * (x0 + W / 2, y0 + H / 2)
        got = measured(crop, spot, x, y)
        if check.passes(got):
            break
        tried.append(got)
    else:
        got = None
    if median > 80 or not (got and check.passes(got)):
        seen_best = max(tried, key=lambda g: g["blocks"], default=None)
        return f"fails check (fit {median:.0f} m, best {seen_best and (seen_best['blocks'], seen_best['offset_m'])})"
    Image.fromarray(crop).save(WORK / "cut" / f"{spot['id']}.png")
    return {
        "spot": spot["id"],
        "frame": frame,
        "date": row["date"],
        "lon": got["lon"],
        "lat": got["lat"],
        "error_m": round(median, 1),
        "offset_m": got["offset_m"],
        "blocks": got["blocks"],
        "p90_m": round(float(np.percentile(err, 90)), 1),
        "matched_share": round(share, 2),
        "matches": len(m),
        "bright": round(float((crop > 215).mean()), 3),
        "contrast": round(float(np.percentile(crop, 98) - np.percentile(crop, 2)), 1),
    }


def measured(crop, spot, x, y):
    """Check the cut against Landsat at its centre, moving the centre if the blocks agree it is off.

    A move needs five blocks that agree. The check then runs again from the new centre.
    """
    for _ in range(2):
        lon, lat = register.transform(fetch_open.CONFIG["crs"], "EPSG:4326", [x], [y])
        lon, lat = round(lon[0], 5), round(lat[0], 5)
        got = check.measure(crop, spot, lon, lat)
        if got["blocks"] < 5 or got["offset_m"] <= check.MAX_OFFSET_M or got["offset_m"] > 600:
            break
        x, y = x + got["dx_m"], y - got["dy_m"]
    return {**got, "lon": lon, "lat": lat}


def work(item):
    name, c, frames = item
    done = WORK / "fit" / f"{name}.json"
    if done.exists():
        return name, "have"
    spot = {"id": name, "lon": c["lon"], "lat": c["lat"]}
    skip = json.loads((Path(__file__).with_name("skip.json")).read_text()).get(name, [])
    wide = {f for f, r in frames.items() if "corners" in r and np.ptp(np.array(r["corners"])[:, 0]) > MAX_DEG}
    ranked = [f for _, f in c["frames"] if f not in skip and f not in wide]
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
