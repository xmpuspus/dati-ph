"""Fetch the clearest open satellite picture for each place and period.

Landsat comes from the Planetary Computer and Sentinel-2 from Earth Search on AWS.
Neither needs a login. Every picture lands on the same grid, so pictures of one place
line up pixel by pixel. A pixel covers 10 m, unless a place sets its own "pixel_m".

A picture on disk is used again while its place, size and pinned day stay the same. Without
a pinned day, the search dates must stay the same. To fetch it once more, delete it from
data/open.

Usage: fetch_open.py [place ...]
"""

import concurrent.futures
import io
import json
import os
import re
import sys
import time
import urllib.request
from datetime import date
from itertools import pairwise
from pathlib import Path

import cv2
import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject, transform, transform_bounds
from rasterio.windows import Window, from_bounds

ROOT = Path(__file__).resolve().parent.parent
CONFIG = json.loads((ROOT / "pipeline" / "places.json").read_text())
OUT = ROOT / "data" / "open"
SEARCH = {
    "landsat": ("https://planetarycomputer.microsoft.com/api/stac/v1/search", "landsat-c2-l2", 40),
    "sentinel": ("https://earth-search.aws.element84.com/v1/search", "sentinel-2-l2a", 35),
}
SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l2"
REFERENCES = ("1990", "1994")  # the fit uses these; merge.py keeps the 2001 picture for its accuracy check
# These go into the environment because rasterio.Env reaches only its own thread.
os.environ.update(
    GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
    GDAL_HTTP_CONNECTTIMEOUT="8",
    GDAL_HTTP_TIMEOUT="20",
    GDAL_HTTP_LOW_SPEED_TIME="8",
    GDAL_HTTP_LOW_SPEED_LIMIT="2000",
    GDAL_HTTP_MAX_RETRY="2",
    GDAL_HTTP_RETRY_DELAY="1",
)
CLOUD_BITS = 0b11110  # Landsat QA_PIXEL: dilated cloud, cirrus, cloud, shadow
CLOUD_CLASSES = (3, 8, 9, 10)  # Sentinel-2 SCL: shadow, two cloud levels, cirrus
HAZY_BLUE = 0.17
COLD_TOP = 13  # degrees Celsius; cloud tops are colder than any ground here
JUMP = 0.04 / 0.0000275  # a jump of 4 points of reflectance, in Landsat's stored numbers
NOT_CLOUD = 0.5 / 0.0000275  # 30 points of reflectance, with the product's offset of 20
CROWD = 30  # bad values within 31 by 31 pixels; good pictures hold at most 9
TRIES = 24
MIN_VALID = 0.97
NUMBER = (int, float)
NAME = re.compile(r"[a-z0-9][a-z0-9 -]*")
# What merge.py needs to know about a picture.
FACTS = {"place": str, "period": str, "date": str, "satellite": str, "scenes": list, "native_m": int}


def read_json(path, kind, missing=None):
    """Read a JSON file that holds this kind of value. Without the file, return missing. Stop on a damaged one."""
    if not path.exists():
        return sys.exit(f"{path} is missing") if missing is None else missing
    try:
        found = json.loads(path.read_text())
    except ValueError:
        found = None
    if not isinstance(found, kind):
        sys.exit(f"{path} is empty or damaged. Get a sound copy of it first.")
    return found


def damaged(path, where):
    sys.exit(f"{path} is damaged at {where}. Get a sound copy of it first.")


def fits(row, needs):
    """Tell whether a row is an object whose values have the kinds that needs lists."""
    if not isinstance(row, dict):
        return False
    return all(isinstance(row.get(k), kind) and not isinstance(row.get(k), bool) for k, kind in needs.items())


def read_rows(path, kind, needs, missing=None):
    """Read rows by their id. Stop on a wrong value, on an id that comes twice, and on one that is no plain name.

    An id becomes part of a path, so it must not lead out of its folder.
    """
    found = read_json(path, kind, missing)
    rows = {}
    for cid, row in found.items() if kind is dict else ((r.get("id") if isinstance(r, dict) else r, r) for r in found):
        if not isinstance(cid, str) or not NAME.fullmatch(cid) or cid in rows or not fits(row, needs):
            damaged(path, cid)
        rows[cid] = row
    return rows


def size_of(path):
    """Return the size of a picture that can be read to its end, or None."""
    try:
        with Image.open(path) as picture:
            picture.load()
            return list(picture.size)
    except (OSError, SyntaxError, ValueError):
        return None


def swap_in(files):
    """Write each file beside its place, and then swap them all in. If a step fails, the old files come back."""
    new, old = ({path: path.with_name(f"{path.name}.{end}") for path in files} for end in ("part", "old"))
    swapped = []
    try:
        for path, data in files.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            new[path].write_bytes(data)
        for path in files:
            old[path].unlink(missing_ok=True)
            if path.exists():
                os.link(path, old[path])  # a second name for the old file, which takes no space
        for path in files:
            swapped.append(path)
            new[path].replace(path)
    except BaseException:
        for path in swapped:
            if old[path].exists():
                old[path].replace(path)
            else:
                path.unlink(missing_ok=True)
        raise
    finally:
        for path in [*new.values(), *old.values()]:
            if path.is_file():
                path.unlink()


def webp(picture, quality, method=6):
    """Return a picture as the bytes of a WebP file."""
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=quality, method=method)
    return out.getvalue()


def json_line(rows):
    """Return a list as the site stores it: on one line, without spaces."""
    return (json.dumps(rows, separators=(",", ":"), ensure_ascii=False) + "\n").encode()


def json_rows(rows):
    """Return a list or an object as data/ stores it: one value on each line, so that a change is easy to read."""
    return (json.dumps(rows, indent=1, ensure_ascii=False) + "\n").encode()


def pixel_m(place):
    """Return how many metres of ground one pixel covers. A place can set its own size, to show a wider area."""
    size = place.get("pixel_m", CONFIG["pixel_m"])
    if not fits({"size": size}, {"size": NUMBER}) or not 1 <= size <= 100:
        sys.exit(f'{place.get("id")}: "pixel_m" in places.json must be a number from 1 to 100')
    return size


def grid(place):
    """Return the affine transform and size of the place's picture."""
    xs, ys = transform("EPSG:4326", CONFIG["crs"], [place["lon"]], [place["lat"]])
    px, w, h = pixel_m(place), CONFIG["width"], CONFIG["height"]
    dx, dy = place.get("shift", (0, 0))
    left = (round((xs[0] - w * px / 2) / px) + dx) * px
    top = (round((ys[0] + h * px / 2) / px) - dy) * px
    return from_origin(left, top, px, px), w, h


def helpers(place):
    """Return the helper boxes of a place.

    A strip that reaches only the rim of the picture gives too few matches for a fit.
    So places.json can name a box for it that holds more of the strip, as a shift in
    pixels to the east and to the south. register.py fits the strip there, and moves
    the result into the picture.
    """
    plain = {k: v for k, v in place.items() if k != "helpers"}
    boxes = place.get("helpers", {}).items()
    return [{**plain, "id": f"{place['id']}-{frame}", "shift": shift} for frame, shift in boxes]


def bounds(place):
    t, w, h = grid(place)
    return (t.c, t.f - h * pixel_m(place), t.c + w * pixel_m(place), t.f)


def get_json(url, body=None):
    head = {"User-Agent": "dati-ph/0.1", "Content-Type": "application/json"}
    req = urllib.request.Request(url, json.dumps(body).encode() if body else None, head)
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.load(r)


def candidates(place, period):
    """Group scenes by day and satellite, clearest first.

    Two Sentinel-2 satellites can pass on one day. Each sees the water and the
    haze at its own angle, so a mix of the two shows a hard edge.
    """
    url, collection, cap = SEARCH[period["source"]]
    box = transform_bounds(CONFIG["crs"], "EPSG:4326", *bounds(place))
    body = {
        "collections": [collection],
        "bbox": list(box),
        "datetime": f"{period['from']}T00:00:00Z/{period['to']}T23:59:59Z",
        "limit": 100,
        "query": {"eo:cloud_cover": {"lt": cap}},
    }
    passes = {}
    for page in range(4):
        found = get_json(url, body)
        for f in found["features"]:
            # Tier 2 scenes can sit kilometres away from their true position.
            if f["properties"].get("landsat:collection_category", "T1") != "T1":
                continue
            key = (f["properties"]["datetime"][:10], f["properties"].get("platform"))
            passes.setdefault(key, []).append(f)
        link = next((x for x in found.get("links", []) if x.get("rel") == "next"), None)
        if not link or page == 3:
            break
        # Some catalogues put the cursor in the address, others in the body.
        url = link.get("href") or url
        body = {**body, **(link.get("body") or {})} if link.get("method", "GET") == "POST" else None
    whole = [(day, fewest(items, box)) for (day, _), items in passes.items() if covers(items, box)]
    return sorted(whole, key=lambda kv: min(f["properties"]["eo:cloud_cover"] for f in kv[1]))


def inside(x, y, ring):
    odd = False
    for (x1, y1), (x2, y2) in pairwise(ring):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            odd = not odd
    return odd


def covers(items, box):
    """Tell whether a day's scenes together hold the box, at a grid of points."""
    rings = []
    for f in items:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        rings += [[tuple(p[:2]) for p in poly[0]] for poly in polys]
    w, s, e, n = box
    return all(any(inside(x, y, r) for r in rings) for x in np.linspace(w, e, 9) for y in np.linspace(s, n, 9))


def fewest(items, box):
    """Keep one scene if it holds the whole box, because one scene has no seam."""
    whole = [f for f in items if covers([f], box)]
    return [min(whole, key=lambda f: f["properties"]["eo:cloud_cover"])] if whole else items


def join(bands, codes=False):
    """Lay the scenes of one pass over each other without an edge. Zero means no data.

    The scene that holds the most of the box sets the level. Each other scene gets
    that level from the ground that both show, and fades in across the whole overlap.
    Mask codes are not amounts of light, so they only fill the gaps.
    """
    bands = sorted(bands, key=lambda b: -(b > 0).sum())
    out = bands[0].astype("f4")
    for band in bands[1:]:
        add, a, b = band.astype("f4"), out > 0, band > 0
        both = a & b
        if codes or both.sum() < 500:
            out = np.where(a, out, add)
            continue
        gain = np.clip(out[both].std() / max(float(add[both].std()), 1e-3), 0.5, 2)
        add = np.maximum((add - add[both].mean()) * gain + out[both].mean(), 1)
        da, db = (np.minimum(cv2.distanceTransform(m.astype("u1"), cv2.DIST_L2, 5), 2000) for m in (a, b))
        out = np.where(a | b, (out * da + add * db) / np.maximum(da + db, 1e-3), 0)
    return np.round(out).astype(bands[0].dtype)


def read(items, asset, place, token, scale=1, nearest=False):
    """Read one band for every scene of a pass and lay it on the place's grid."""
    t, w, h = grid(place)
    t = t * t.scale(scale, scale)
    out = np.zeros((h // scale, w // scale), "u2")
    bands = [out]
    for f in items:
        a = f["assets"].get(asset)
        if not a:
            continue
        href = a["href"] + (f"?{token}" if token else "")
        with (
            rasterio.open(href) as src,
            WarpedVRT(
                src,
                crs=CONFIG["crs"],
                transform=t,
                width=out.shape[1],
                height=out.shape[0],
                resampling=Resampling.nearest if nearest else Resampling.cubic,
                nodata=0,
            ) as v,
        ):
            bands.append(v.read(1))
    return join(bands, codes=nearest)


def clear_share(items, place, source, token, pinned=False):
    mask = "qa_pixel" if source == "landsat" else "scl"
    if bare := [f["id"] for f in items if mask not in f["assets"]]:
        # read() gives zeros for a missing band, and those would pass for a day under full cloud.
        raise rasterio.errors.RasterioError(f"{bare[0]} has no cloud mask")
    q = read(items, mask, place, token, scale=6, nearest=True)
    if source == "landsat":
        good = (q > 1) & ((q & CLOUD_BITS) == 0)
    else:
        good = (q > 0) & ~np.isin(q, CLOUD_CLASSES)
    # Some old Landsat scenes are solid cloud, and their own mask calls them clear.
    # Cloud and haze are bright in blue. Land and sea are not.
    dn = read(items, "blue", place, token, scale=6).astype("f4")
    blue = dn * 0.0000275 - 0.2 if source == "landsat" else dn / 10000
    good &= dn > 0
    if source == "landsat":
        warm = read(items, "lwir", place, token, scale=6).astype("f4") * 0.00341802 + 149 - 273.15
        good &= warm > COLD_TOP
    if pinned:
        return float(good.mean())
    good &= blue < HAZY_BLUE
    if np.median(blue[dn > 0]) > 0.11:
        return 0.0
    return float(good.mean())


def unlike(band, others, where):
    """Tell how far a band lies from the value that the other two predict for the same spot.

    In a dense knot most neighbours are bad too, so the neighbours cannot tell which
    values are bad. The other bands can. The fit drops bad values until the rest agree.
    """
    x = np.stack([np.ones(where.sum()), *(b[where] for b in others)], -1).astype("f8")
    y = band[where].astype("f8")
    ok = np.ones(y.size, bool)
    for limit in (2.5, 1.25, 0.75, 0.75):
        k, *_ = np.linalg.lstsq(x[ok], y[ok], rcond=None)
        ok = np.abs(y - x @ k) < limit * JUMP
    miss = np.zeros(band.shape)
    miss[where] = y - x @ k
    return miss


def mend(bands):
    """Replace bad detector values with the value that the other two bands call for.

    The good ground around the bad pixels shows how the three bands go together. A
    middle value of the neighbours would turn a pale spot, such as a house, teal.

    Landsat 5 spoiled the red band for two sweeps of its mirror over Pinatubo in 1989.
    A bad value jumps in one band while the other two stay level. A red roof does that
    too, but alone. So only a crowd of jumps counts, and only on ground without cloud.
    """
    near = [cv2.medianBlur(b, 5) for b in bands]
    size = [np.abs(b.astype("i4") - n) for b, n in zip(bands, near, strict=True)]
    ground = np.median(near, axis=0) < NOT_CLOUD  # a cloud is bright in every band, a bad patch in one
    out = []
    for i, band in enumerate(bands):
        others = np.maximum(*(s for j, s in enumerate(size) if j != i))
        strong = ground & (size[i] > JUMP) & (others < size[i] / 4)
        count = cv2.boxFilter(strong.astype("f4"), -1, (31, 31), normalize=False, borderType=cv2.BORDER_CONSTANT)
        if count.max() < CROWD:
            out.append(band)
            continue
        # A sweep of the mirror runs sideways, so look farther to the sides only.
        close = cv2.dilate((count >= CROWD).astype("u1"), np.ones((1, 121), "u1")) > 0
        close &= ground & (np.min(bands, axis=0) > 0)
        miss = unlike(band, [b for j, b in enumerate(bands) if j != i], close)
        out.append(np.where(np.abs(miss) > JUMP * 0.75, np.round(np.maximum(band - miss, 1)), band).astype(band.dtype))
    return out


def own_grid(f, asset, place, token):
    """Read a band on the satellite's own grid, a little wider than the place."""
    href = f["assets"][asset]["href"] + (f"?{token}" if token else "")
    with rasterio.open(href) as src:
        box = transform_bounds(CONFIG["crs"], src.crs, *bounds(place))
        win = from_bounds(*box, src.transform).round_offsets().round_lengths()
        win = Window(win.col_off - 20, win.row_off - 20, win.width + 40, win.height + 40)
        return src.read(1, window=win, boundless=True, fill_value=0), src.window_transform(win), src.crs


def lay(band, at, crs, place):
    """Lay an array from the satellite's own grid on the place's grid."""
    t, w, h = grid(place)
    out = np.zeros((h, w), band.dtype)
    to = {"dst_transform": t, "dst_crs": CONFIG["crs"], "dst_nodata": 0}
    reproject(band, out, src_transform=at, src_crs=crs, src_nodata=0, resampling=Resampling.cubic, **to)
    return out


def repair(bands, items, names, place, token):
    """Mend each Landsat scene on its own grid, and change only the pixels that a bad value touches."""
    stored, mended = [], []
    for f in items:
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            got = list(pool.map(lambda n, f=f: own_grid(f, n, place, token), names))
        stored.append(got)
        mended.append([(new, *g[1:]) for new, g in zip(mend([g[0] for g in got]), got, strict=True)])
    out = []
    for i, band in enumerate(bands):
        if all(np.array_equal(a[i][0], b[i][0]) for a, b in zip(stored, mended, strict=True)):
            out.append(band)
            continue
        old, new = (join([lay(*scene[i], place) for scene in scenes]) for scenes in (stored, mended))
        out.append(np.where(old != new, new, band))
    return out


def picture(items, place, source, token):
    names = ("red", "green", "blue")
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        bands = list(pool.map(lambda n: read(items, n, place, token), names))
    # Both products store surface reflectance with a scale and an offset.
    if source == "landsat":
        scale, offset = 0.0000275, 0.2
    else:
        scale, offset = 1 / 10000, 0 if items[0]["properties"].get("earthsearch:boa_offset_applied", True) else 0.1
    rgb = np.stack(bands, -1).astype("f4") * scale - offset
    valid = np.stack(bands, -1).min(-1) > 0
    if not valid.any():
        return np.zeros(rgb.shape, "u1"), 0.0
    lo = np.percentile(rgb[valid], 1, axis=0)
    hi = np.percentile(rgb[valid], 99.3, axis=0)
    hi = np.maximum(hi, hi.mean() * 0.8)
    if source == "landsat":
        rgb = np.stack(repair(bands, items, names, place, token), -1).astype("f4") * scale - offset
    z = np.clip((rgb - lo) / (hi - lo), 0, 1) ** 0.72
    return (z * 255).astype("u1"), float(valid.mean())


def clearest(looked):
    """Return the clear share, the day and the scenes of the clearest day. The first of two that are almost equal wins."""
    best = (0.0, None, None)
    for entry in looked:
        if entry[0] > best[0] + 0.002:
            best = entry
    return best


def build(place, period, token):
    source = period["source"]
    days = candidates(place, period)
    tok = token if source == "landsat" else None
    # A person picked some days. Fresh volcanic ash is as bright as cloud, and the stories name the other days.
    pin = (place.get("pin") or {}).get(period["id"])
    if pin:
        days = [d for d in days if d[0] == pin]

    unread = []

    def look(entry):
        for wait in (3, None):
            try:
                return clear_share(entry[1], place, source, tok, pinned=bool(pin))
            except rasterio.errors.RasterioError:
                if wait is None:
                    unread.append(entry[0])
                    return 0.0
                time.sleep(wait)

    looked, short = [], []

    def covering(limit):
        """Make the picture of the clearest day. Where its scenes leave a part of the box empty, take the next day."""
        while (best := clearest(looked))[0] > limit:
            img, valid = picture(best[2], place, source, tok)
            if valid >= MIN_VALID:
                return *best, img, valid
            short.append(f"{best[1]} covers only {valid:.0%} of the box")
            looked.remove(best)
        return None

    found = None
    for i in range(0, min(period.get("tries", TRIES), len(days)), 6):
        batch = days[i : i + 6]
        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            looked += [(share, *entry) for entry, share in zip(batch, pool.map(look, batch), strict=True)]
        if found := covering(period.get("enough", 0.99)):
            break
    found = found or covering(0)
    if not found:
        why = f"could not read {len(unread)} of {len(days)} days" if unread else f"no scene in {len(days)} days"
        return {"place": place["id"], "period": period["id"], "error": short[0] if short else why}
    share, day, items, img, valid = found
    folder = OUT / place["id"]
    folder.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(folder / f"{period['id']}.png")
    p = items[0]["properties"]
    return {
        "place": place["id"],
        "period": period["id"],
        "date": day,
        "satellite": p.get("platform"),
        "scenes": sorted(f["id"] for f in items),
        "clear_share": round(share, 3),
        "valid_share": round(valid, 3),
        "native_m": 30 if source == "landsat" else 10,
    }


def ground(place):
    """Return what the picture of a place shows. A note beside a saved picture holds it, to tell when the place moved."""
    shown = {
        "centre": [place["lon"], place["lat"]],
        "shift": list(place.get("shift", (0, 0))),
        "size": [CONFIG["width"], CONFIG["height"]],
    }
    # The notes of the other places have no pixel size, and those pictures must stay in use.
    return shown | ({"pixel_m": place["pixel_m"]} if "pixel_m" in place else {})


def window(place, period):
    """Return what a saved picture depends on. The search dates count only where no day is pinned."""
    pin = (place.get("pin") or {}).get(period["id"])
    return {**ground(place), "day": pin or [period["source"], period["from"], period["to"]]}


def saved(place, period):
    """Return the facts of a picture that is on disk and still fits the place, or None."""
    file, want = OUT / place["id"] / f"{period['id']}.png", window(place, period)
    try:
        note = json.loads(file.with_suffix(".json").read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(note, dict) or note.get("window") != want or size_of(file) != want["size"]:
        return None
    row = note.get("row")
    return row if fits(row, FACTS) and possible(row, place, period) else None


def possible(row, place, period):
    """Tell whether saved facts can be about this picture. merge.py shows them beside it."""
    pin = (place.get("pin") or {}).get(period["id"])
    try:
        day = date.fromisoformat(row["date"]).isoformat()
    except ValueError:
        return False
    if day != row["date"] or not (day == pin if pin else period["from"] <= day <= period["to"]):
        return False
    if not row["scenes"] or not all(isinstance(s, str) for s in row["scenes"]):
        return False
    native = 30 if period["source"] == "landsat" else 10
    return (row["place"], row["period"], row["native_m"]) == (place["id"], period["id"], native)


def fetch(place, period, token):
    """Build a picture, and save a note beside it. A failed one leaves no note, so the next run tries again."""
    note = OUT / place["id"] / f"{period['id']}.json"
    note.unlink(missing_ok=True)
    row = build(place, period, token)
    if "error" not in row:
        note.write_text(json.dumps({"window": window(place, period), "row": row}, indent=1) + "\n")
    return row


def main():
    want = set(sys.argv[1:])
    places = [p for p in CONFIG["places"] if not want or p["id"] in want]
    jobs = [(p, q) for p in places for q in CONFIG["periods"]]
    jobs += [(box, q) for p in places for box in helpers(p) for q in CONFIG["periods"] if q["id"] in REFERENCES]
    rows = [saved(*j) for j in jobs]
    token = None if all(rows) else get_json(SAS)["token"]
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(lambda j, row: row or fetch(*j, token), jobs, rows))
    for r in rows:
        print(*(f"{k}={v}" for k, v in r.items() if k != "scenes"))
    if any("error" in r for r in rows):
        return 1
    for p in places:
        mine = [r for r in rows if r["place"] == p["id"]]
        (OUT / p["id"]).mkdir(parents=True, exist_ok=True)
        (OUT / p["id"] / "scenes.json").write_text(json.dumps(mine, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
