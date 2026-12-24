"""Line up a spy photo preview with the open satellite pictures of the same place.

The film was shot by a swinging panoramic camera, and USGS gives only rough corner
positions, off by a few kilometres. This script cuts the reference picture into
patches, finds each patch in the photo, keeps the matches that agree with each
other, and fits a smooth curve through them.

The error it reports comes from matches that the fit did not use.

Usage: register.py PLACE FRAME
"""

import json
import sys
from functools import lru_cache

import cv2
import numpy as np
from fetch_open import CONFIG, REFERENCES, ROOT, grid, helpers, pixel_m
from PIL import Image
from rasterio.warp import transform

Image.MAX_IMAGE_PIXELS = None
SPY = ROOT / "data" / "spy"
ALIGNED = ROOT / "data" / "aligned"
MARGIN = 700  # extra pixels around the box, because the corners are off by up to 7 km
FRAME_ROWS = 1840  # the rows below this hold the film edge and its label
MIN_MATCHES = 100
TILE = 725  # the scanner joined its tiles after this many columns
WIDE_DEG = 2  # a strip wider than this needs the model of the swinging camera
SWING = np.radians(30)  # half the swing across one wide strip
SQUEEZE = 1.36  # the film holds less ground top to bottom than the corners say
STARTS_KM = ((0, 0), (6, 0), (-6, 0), (0, 5), (0, -5), (6, 5), (-6, -5), (6, -5), (-6, 5))  # east and south


def film(frame):
    return np.asarray(Image.open(SPY / f"{frame}.jpg").convert("L"))[:FRAME_ROWS].astype("f4")


def load_photo(frame):
    """Read a preview and remove the tone steps where the scanner joined its tiles.

    A real edge on the ground seldom runs straight down the whole strip. So a jump
    in the median of a whole column marks a join. Only the fit uses this copy.
    """
    a = film(frame)
    body = a[60:-60]
    jump = np.zeros(a.shape[1], "f4")
    jump[3:-3] = np.median(body[:, 6:] - body[:, :-6], axis=0)
    shift = np.zeros(a.shape[1], "f4")
    left = np.abs(jump)
    while left.max() > 4:
        x = int(left.argmax())
        shift[x:] -= jump[x]
        left[max(0, x - 12) : x + 13] = 0
    inner = slice(200, a.shape[1] - 200)
    shift -= np.median(shift[inner])
    return np.clip(drop_lines(a + shift), 0, 255).astype("u1")


def drop_lines(a):
    """Fill the thin dark or light lines that the joins leave behind."""
    side = (a[60:-60, :-12] + a[60:-60, 12:]) / 2
    line = np.zeros(a.shape[1], "f4")
    line[6:-6] = np.median(a[60:-60, 6:-6] - side, axis=0)
    left = np.abs(line)
    left[:60] = left[-60:] = 0
    while left.max() > 1.6:
        x = int(left.argmax())
        lo, hi = x - 6, x + 6
        w = np.linspace(0, 1, hi - lo + 1)
        a[:, lo : hi + 1] = a[:, [lo]] * (1 - w) + a[:, [hi]] * w
        left[max(0, x - 16) : x + 17] = 0
    return a


def scan_joins(a):
    """Find the columns where the scanner joined its tiles. They come every TILE columns.

    A ridge can also run straight down the strip, but it does not repeat.
    """
    body = a[110:-60]
    rise = np.zeros(a.shape[1], "f4")
    rise[2:-2] = np.abs(np.median(body[:, 4:] - body[:, :-4], axis=0))
    rise = cv2.blur(np.minimum(rise, 8)[None], (3, 1))[0]
    near = cv2.blur(rise[None], (5, 1))[0]
    phase = int(near[: len(near) // TILE * TILE].reshape(-1, TILE).sum(0).argmax())
    spans = [(max(0, x - 5), x + 6) for x in range(phase, a.shape[1], TILE)]
    return [lo + int(rise[lo:hi].argmax()) for lo, hi in spans]


def join_step(body, x):
    """Measure the tone step at a join, on the rows with the smoothest ground beside it."""
    left, right = body[:, x - 19 : x - 5], body[:, x + 6 : x + 20]
    rough = left.std(1) + right.std(1)
    rows = rough <= np.percentile(rough, 40)
    return float(np.median(right[rows].mean(1) - left[rows].mean(1)))


def clean(a):
    """Even out the scanner's shading, tone steps and thin lines, for the picture that the site shows.

    load_photo also takes some ridges for lines, and it smears them sideways. The
    fit still uses that copy, because a new copy would move the pictures.
    """
    joins = [x for x in scan_joins(a) if 20 <= x < a.shape[1] - 20]
    total = np.cumsum([0, *(join_step(a[110:-60], x) for x in joins)])
    cols = np.arange(a.shape[1])
    middle = np.concatenate([[joins[0] - TILE / 2], np.array(joins) + TILE / 2])
    a = a - total[np.searchsorted(joins, cols, side="right")] + np.interp(cols, middle, total)
    for x in joins:
        lo, hi = x - 4, x + 4
        w = np.linspace(0, 1, hi - lo + 1)
        a[:, lo : hi + 1] = a[:, [lo]] * (1 - w) + a[:, [hi]] * w
    return a.astype("f4")


def save_strip(folder, frame, img, seen):
    """Save a strip in steps of 1/64 grey level, because the merge stretches faint contrast several times."""
    fine = np.round(np.where(seen, np.clip(img, 0, 255), 0) * 64).astype("u2")
    Image.fromarray(fine).save(folder / f"{frame}.png")
    Image.fromarray((seen * 255).astype("u1")).save(folder / f"{frame}-seen.png")


def load_strip(folder, frame):
    img = np.asarray(Image.open(folder / f"{frame}.png")).astype("f4") / 64
    return img, np.asarray(Image.open(folder / f"{frame}-seen.png")) > 0


def film_rows(photo, swung=False):
    """Find the first and last rows with a picture, inside the film edge.

    The forward camera's strips start with black. The other camera's strips start
    with a white line, a dark band and a bright rim, and none of these is ground.
    On a wide strip the rim is too faint to find by its brightness, so skip more rows
    there. Its lower end is clean, and its neighbour overlaps it by a few rows only.
    """
    mid = photo[:, photo.shape[1] // 4 : -photo.shape[1] // 4]
    level = np.median(mid, axis=1)
    above = np.flatnonzero(np.abs(level[:140] / np.median(level[140:240]) - 1) > 0.22)
    below = np.flatnonzero(np.abs(level[-140:] / np.median(level[-240:-140]) - 1) > 0.22)
    first = int(above[-1]) + 1 if len(above) else 0
    last = len(level) - 140 + int(below[0]) - 1 if len(below) else len(level) - 1
    return (first + 24, last - 4) if swung else (first + 14, last - 14)


@lru_cache(maxsize=1)
def strips():
    """Return the day, the rough corners and the preview address of every strip, by its number."""
    return json.loads((ROOT / "data" / "game" / "frames.json").read_text())


def corners(frame):
    return np.array(strips()[frame]["corners"], "f8")  # NW, NE, SE, SW as lon, lat


def bilinear(c, u, v):
    u, v = u[..., None], v[..., None]
    return (1 - v) * ((1 - u) * c[0] + u * c[1]) + v * ((1 - u) * c[3] + u * c[2])


def rough_map(frame, place, size):
    """Map each pixel of the wide grid to a rough photo pixel."""
    w, h = size
    t, gw, gh = grid(place)
    c = corners(frame)
    xs, ys = transform("EPSG:4326", CONFIG["crs"], c[:, 0], c[:, 1])
    dst = np.column_stack([(np.array(xs) - t.c) / t.a + MARGIN, (np.array(ys) - t.f) / t.e + MARGIN]).astype("f4")
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], "f4")
    return cv2.getPerspectiveTransform(dst, src), (gw + 2 * MARGIN, gh + 2 * MARGIN)


def swing_map(frame, place, size, start=(0, 0)):
    """Map each pixel of the wide grid to a rough photo pixel, for a strip wider than WIDE_DEG.

    The camera swung across such a strip, so the ground is squeezed toward both ends.
    pipeline/game/align.py fitted the two numbers of this model.
    """
    w, h = size
    t, gw, gh = grid(place)
    t = t @ t.translation(start[0] * 1000 / t.a, start[1] * 1000 / t.a)
    c = corners(frame)
    step = 40
    out_w, out_h = gw + 2 * MARGIN, gh + 2 * MARGIN
    gx, gy = np.meshgrid(np.arange(0, out_w + step, step), np.arange(0, out_h + step, step))
    lonlat = transform(CONFIG["crs"], "EPSG:4326", (t.c + (gx - MARGIN) * t.a).ravel(), (t.f + (gy - MARGIN) * t.e).ravel())
    goal = np.stack(lonlat, -1).reshape(*gx.shape, 2)
    u, v = np.full(gx.shape, 0.5), np.full(gx.shape, 0.5)
    for _ in range(8):  # Newton steps, because bilinear() has no simple inverse
        here = bilinear(c, u, v)
        du, dv = (bilinear(c, u + 1e-4, v) - here) / 1e-4, (bilinear(c, u, v + 1e-4) - here) / 1e-4
        off = goal - here
        det = du[..., 0] * dv[..., 1] - dv[..., 0] * du[..., 1]
        u = u + (dv[..., 1] * off[..., 0] - dv[..., 0] * off[..., 1]) / det
        v = v + (du[..., 0] * off[..., 1] - du[..., 1] * off[..., 0]) / det
    theta = np.arctan((2 * u - 1) * np.tan(SWING))
    sx, sy = (theta / SWING + 1) / 2 * w, (0.5 + (v - 0.5) * SQUEEZE * np.cos(theta)) * h
    ix, iy = np.meshgrid(np.arange(out_w, dtype="f4") / step, np.arange(out_h, dtype="f4") / step)
    return tuple(cv2.remap(m.astype("f4"), ix, iy, cv2.INTER_LINEAR) for m in (sx, sy))


def flatten(a, sigma):
    """Remove slow brightness change so that patches compare by texture."""
    a = a.astype("f4")
    mean = cv2.GaussianBlur(a, (0, 0), sigma)
    dev = np.sqrt(cv2.GaussianBlur((a - mean) ** 2, (0, 0), sigma)) + 4
    return np.clip((a - mean) / dev, -2.5, 2.5)


def match(ref, wide, guess, half, reach, step, floor, clear_by=0.0):
    """Find reference patches in the wide photo near the guessed position.

    With clear_by, a patch counts only if its best position beats every other
    position by that much. Open water and even fields fail this test.
    """
    found = []
    gh, gw = ref.shape
    for y in range(half, gh - half, step):
        for x in range(half, gw - half, step):
            patch = ref[y - half : y + half, x - half : x + half]
            if patch.std() < 0.35:
                continue
            px, py = guess(x, y)
            x0, y0 = round(float(px)) - half - reach, round(float(py)) - half - reach
            x1, y1 = x0 + 2 * (half + reach), y0 + 2 * (half + reach)
            if x0 < 0 or y0 < 0 or x1 > wide.shape[1] or y1 > wide.shape[0]:
                continue
            area = wide[y0:y1, x0:x1]
            if area.std() < 0.2:
                continue
            score = cv2.matchTemplate(area, patch, cv2.TM_CCOEFF_NORMED)
            _, top, _, (mx, my) = cv2.minMaxLoc(score)
            if top < floor:
                continue
            if clear_by:
                rest = score.copy()
                rest[max(0, my - 6) : my + 7, max(0, mx - 6) : mx + 7] = -1
                if top - rest.max() < clear_by:
                    continue
            found.append((x, y, x0 + mx + half, y0 + my + half, top))
    return np.array(found, "f8").reshape(-1, 5)


def terms(x, y, degree):
    x, y = (np.asarray(x) - 920) / 920, (np.asarray(y) - 690) / 690
    cols = [np.ones_like(x), x, y]
    if degree >= 2:
        cols += [x * x, x * y, y * y]
    if degree >= 3:
        cols += [x**3, x * x * y, x * y * y, y**3]
    return np.stack(cols, -1)


def fit(m, degree):
    k, *_ = np.linalg.lstsq(terms(m[:, 0], m[:, 1], degree), m[:, 2:4], rcond=None)
    return k


def miss(m, k, degree):
    return np.hypot(*(terms(m[:, 0], m[:, 1], degree) @ k - m[:, 2:4]).T)


def agree(m, degree, start, stop):
    """Drop matches that disagree with the fit until the rest hold together."""
    limit = start
    while True:
        k = fit(m, degree)
        keep = miss(m, k, degree) < limit
        if keep.sum() < 4 * k.shape[0]:
            return m[:0], k
        m = m[keep]
        if limit <= stop:
            return m, fit(m, degree)
        limit = max(stop, limit * 0.7)


def held_out_error(m, degree, folds=5):
    """Measure the error on matches that each fit did not see, by blocks of the picture."""
    block = (m[:, 0] // 230).astype(int) * 31 + (m[:, 1] // 230).astype(int)
    ids = np.unique(block)
    order = np.random.default_rng(7).permutation(len(ids))
    out = []
    for f in range(folds):
        test = np.isin(block, ids[order[f::folds]])
        if test.any() and (~test).sum() > 4 * terms(0, 0, degree).shape[-1]:
            out.append(miss(m[test], fit(m[~test], degree), degree))
    return np.concatenate(out) if out else np.array([np.inf])


def keeps_shape(k):
    """Tell whether the cubic fit stays smooth over the whole picture, not only near the matches.

    A cubic can fold back on itself where no match holds it. There, the area of a
    ground pixel in the photo shrinks to zero or turns negative.
    """
    yy, xx = np.mgrid[0 : CONFIG["height"] : 20, 0 : CONFIG["width"] : 20]
    pos = terms(xx, yy, 3) @ k
    across, down = np.gradient(pos, 20, axis=1), np.gradient(pos, 20, axis=0)
    area = across[..., 0] * down[..., 1] - across[..., 1] * down[..., 0]
    return bool(area.min() > 0.5 and area.max() < 2)


def run(place, frame):
    """Line up one strip. A failed strip leaves no earlier result behind."""
    for end in (".png", "-seen.png", ".json"):
        (ALIGNED / place["id"] / f"{frame}{end}").unlink(missing_ok=True)
    box = next((b for b in helpers(place) if b["id"].endswith(frame)), None)
    if not box:
        return line_up(place, frame)
    report = {**run(box, frame), "place": place["id"]}
    return carry(box, place, frame, report) if report["ok"] else report


def carry(box, place, frame, report):
    """Move a strip from its helper box into the place's picture, by whole pixels."""
    size = (CONFIG["width"], CONFIG["height"])
    dx, dy = box["shift"]
    img, seen = load_strip(ALIGNED / box["id"], frame)
    move = np.array([[1, 0, dx], [0, 1, dy]], "f4")
    img, seen = (cv2.warpAffine(a, move, size, flags=cv2.INTER_NEAREST) for a in (img, seen.astype("u1")))
    folder = ALIGNED / place["id"]
    folder.mkdir(parents=True, exist_ok=True)
    save_strip(folder, frame, img, seen > 0)
    report = {**report, "picture_covered": round(float(seen.mean()), 3)}
    (folder / f"{frame}.json").write_text(json.dumps(report, indent=1) + "\n")
    return report


def line_up(place, frame):
    """Fit a strip. The corners of a wide strip can be off by more than the search reaches, so try more starts."""
    swung = np.ptp(corners(frame)[:, 0]) > WIDE_DEG
    for start in STARTS_KM if swung else STARTS_KM[:1]:
        report = line_up_from(place, frame, swung, start)
        if report["ok"]:
            break
    return report


def line_up_from(place, frame, swung, start):
    left, right = 0, None
    if swung:
        photo = np.clip(clean(film(frame)), 0, 255).astype("u1")
        mx, my = swing_map(frame, place, (photo.shape[1], photo.shape[0]), start)
        # OpenCV cannot read a picture with more than 32,767 columns, so cut out the part that counts.
        left, right = max(0, int(mx.min()) - 60), int(mx.max()) + 60
        wide = cv2.remap(photo[:, left:right], mx - left, my, cv2.INTER_LINEAR)
    else:
        photo = load_photo(frame)
        h, size = rough_map(frame, place, (photo.shape[1], photo.shape[0]))
        wide = cv2.warpPerspective(photo, h, size, flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP)
    best = None
    for period in REFERENCES:
        ref = np.asarray(Image.open(ROOT / "data" / "open" / place["id"] / f"{period}.png").convert("L"))
        rs, ws = (cv2.resize(a, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA) for a in (ref, wide))
        q = MARGIN / 4
        m = match(flatten(rs, 14), flatten(ws, 14), lambda x, y, q=q: (x + q, y + q), 34, 125, 14, 0.3)
        if len(m) < 12:
            continue
        inl = cv2.estimateAffine2D(m[:, :2].astype("f4"), m[:, 2:4].astype("f4"), ransacReprojThreshold=5, maxIters=20000)
        a, keep = inl
        n = int(keep.sum()) if a is not None else 0
        if best is None or n > best[0]:
            best = (n, len(m), period, a, ref)
    if best is None or best[0] < 8:
        return {"place": place["id"], "frame": frame, "ok": False, "coarse": best[:3] if best else None}
    n, total, period, a, ref = best
    guess = lambda x, y: (a[0, 0] * x + a[0, 1] * y + a[0, 2] * 4, a[1, 0] * x + a[1, 1] * y + a[1, 2] * 4)
    fine_ref, fine_wide = flatten(ref, 30), flatten(wide, 30)
    m = match(fine_ref, fine_wide, guess, 48, 45, 40, 0.32)
    m, k = agree(m, 2, 40, 9)
    if not len(m):
        return {"place": place["id"], "frame": frame, "ok": False, "coarse": (n, total, period)}
    k2 = k
    near = lambda x, y: tuple((terms(x, y, 2) @ k2).tolist())
    m = match(fine_ref, fine_wide, near, 32, 14, 26, 0.36)
    m, k = agree(m, 3, 12, 5)
    if not len(m):
        return {"place": place["id"], "frame": frame, "ok": False, "coarse": (n, total, period)}
    err = held_out_error(m, 3) * pixel_m(place)
    if len(m) < MIN_MATCHES or not np.isfinite(err).all():
        return {"place": place["id"], "frame": frame, "ok": False, "coarse": (n, total, period), "fine_matches": len(m)}
    if not keeps_shape(k):
        return {"place": place["id"], "frame": frame, "ok": False, "folds": True, "fine_matches": len(m)}
    gw, gh = CONFIG["width"], CONFIG["height"]
    yy, xx = np.mgrid[0:gh, 0:gw]
    pos = terms(xx, yy, 3) @ k
    if swung:
        px, py = pos[..., 0].astype("f4"), pos[..., 1].astype("f4")
        sx, sy = (cv2.remap(m, px, py, cv2.INTER_LINEAR, borderValue=-1) for m in (mx, my))
    else:
        one = np.concatenate([pos, np.ones((*pos.shape[:2], 1))], -1) @ h.T
        sx, sy = (one[..., 0] / one[..., 2]).astype("f4"), (one[..., 1] / one[..., 2]).astype("f4")
    show = clean(film(frame))
    out = cv2.remap(show[:, left:right], sx - left, sy, cv2.INTER_CUBIC, borderValue=0)
    first, last = film_rows(show, swung)
    seen = (sx > 2) & (sy > first) & (sx < show.shape[1] - 3) & (sy < last)
    folder = ALIGNED / place["id"]
    folder.mkdir(parents=True, exist_ok=True)
    save_strip(folder, frame, out, seen)
    near_match = np.zeros((gh, gw), "u1")
    for x, y in m[:, :2].astype(int):
        cv2.circle(near_match, (int(x), int(y)), 150, 255, -1)
    report = {
        "place": place["id"],
        "frame": frame,
        "ok": True,
        "reference": period,
        "coarse_matches": n,
        "fine_matches": len(m),
        "median_error_m": round(float(np.median(err)), 1),
        "p90_error_m": round(float(np.percentile(err, 90)), 1),
        "picture_covered": round(float(seen.mean()), 3),
        "area_near_a_match": round(float((near_match[seen] > 0).mean()), 3) if seen.any() else 0,
    }
    if swung:
        x, y = transform("EPSG:4326", CONFIG["crs"], *corners(frame)[:2].T)
        report["detail_m"] = round(float(np.hypot(x[1] - x[0], y[1] - y[0])) / show.shape[1])
    (folder / f"{frame}.json").write_text(json.dumps(report, indent=1) + "\n")
    return report


if __name__ == "__main__":
    spot = next(p for p in CONFIG["places"] if p["id"] == sys.argv[1])
    result = run(spot, sys.argv[2])
    print(json.dumps(result))
    sys.exit(0 if result["ok"] else 1)
