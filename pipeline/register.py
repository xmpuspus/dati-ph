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

import cv2
import numpy as np
from fetch_open import CONFIG, ROOT, grid
from PIL import Image
from rasterio.warp import transform

Image.MAX_IMAGE_PIXELS = None
SPY = ROOT / "data" / "spy"
ALIGNED = ROOT / "data" / "aligned"
REFERENCES = ("1990", "1994")  # merge.py keeps the 2001 picture for its accuracy check
MARGIN = 700  # extra pixels around the box, because the corners are off by up to 7 km
FRAME_ROWS = 1840  # the rows below this hold the film edge and its label
MIN_MATCHES = 100


def load_photo(frame):
    """Read a preview and remove the tone steps where the scanner joined its tiles.

    A real edge on the ground seldom runs straight down the whole strip. So a jump
    in the median of a whole column marks a join.
    """
    a = np.asarray(Image.open(SPY / f"{frame}.jpg").convert("L"))[:FRAME_ROWS].astype("f4")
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


def film_rows(photo):
    """Find the first and last rows with a picture, inside the black film edge."""
    mid = photo[:, photo.shape[1] // 4 : -photo.shape[1] // 4]
    level = np.median(mid, axis=1)
    lit = np.flatnonzero(level > 0.45 * np.median(level))
    return int(lit[0]) + 14, int(lit[-1]) - 14


def corners(frame):
    rows = json.loads((SPY / "corners.json").read_text())
    return np.array(rows[frame]["corners"], "f8")  # NW, NE, SE, SW as lon, lat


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
    return line_up(place, frame)


def line_up(place, frame):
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
    err = held_out_error(m, 3) * CONFIG["pixel_m"]
    if len(m) < MIN_MATCHES or not np.isfinite(err).all():
        return {"place": place["id"], "frame": frame, "ok": False, "coarse": (n, total, period), "fine_matches": len(m)}
    if not keeps_shape(k):
        return {"place": place["id"], "frame": frame, "ok": False, "folds": True, "fine_matches": len(m)}
    gw, gh = CONFIG["width"], CONFIG["height"]
    yy, xx = np.mgrid[0:gh, 0:gw]
    pos = terms(xx, yy, 3) @ k
    one = np.concatenate([pos, np.ones((*pos.shape[:2], 1))], -1) @ h.T
    sx, sy = (one[..., 0] / one[..., 2]).astype("f4"), (one[..., 1] / one[..., 2]).astype("f4")
    out = cv2.remap(photo, sx, sy, cv2.INTER_CUBIC, borderValue=0)
    first, last = film_rows(photo)
    seen = (sx > 2) & (sy > first) & (sx < photo.shape[1] - 3) & (sy < last)
    folder = ALIGNED / place["id"]
    folder.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.where(seen, out, 0).astype("u1")).save(folder / f"{frame}.png")
    Image.fromarray((seen * 255).astype("u1")).save(folder / f"{frame}-seen.png")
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
    (folder / f"{frame}.json").write_text(json.dumps(report, indent=1) + "\n")
    return report


if __name__ == "__main__":
    spot = next(p for p in CONFIG["places"] if p["id"] == sys.argv[1])
    result = run(spot, sys.argv[2])
    print(json.dumps(result))
    sys.exit(0 if result["ok"] else 1)
