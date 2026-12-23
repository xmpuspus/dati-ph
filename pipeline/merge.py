"""Merge the aligned strips of each place into one picture and write the site's files.

The first frame in frames.json is the main picture. The others only fill the parts
that it does not reach. The last step measures the leftover shift against the 2001
picture, which the fit never used.

A new place gets "story": false in its place.json, and index.json leaves it out. When its story exists, remove that line and run --index.

Usage: merge.py [place ...] or merge.py --index
"""

import json
import sys

import cv2
import numpy as np
from fetch_open import CONFIG, ROOT, grid
from PIL import Image
from rasterio.warp import transform
from register import flatten, load_strip, match

FRAMES = json.loads((ROOT / "pipeline" / "frames.json").read_text())["places"]
META = json.loads((ROOT / "data" / "spy" / "corners.json").read_text())
SITE = ROOT / "app" / "public" / "scenes"
FEATHER = 60
CHECK = "2001"  # register.py never fits to this picture


def cloud_floor(a, both):
    """Return the brightness above which a pixel is likely a cloud."""
    return max(150, np.percentile(a[both], 80) + 25) if both.any() else 255


def level(add, base, both):
    """Give the filler the brightness and contrast of the main picture, place by place.

    The two cameras looked at different angles, so glint and haze differ from spot
    to spot. One level for the whole strip would leave a box on the water and a dark
    hole in the haze. So the slow difference between the strips goes too. Clouds do
    not count, because they sit at another spot in each view.
    """
    if both.sum() < 5000:
        return add
    a, b = add[both], base[both]
    add = np.clip((add - a.mean()) / (a.std() + 1e-3) * b.std() + b.mean(), 0, 255)
    calm = both & (base < cloud_floor(base, both)) & (add < cloud_floor(add, both))
    for reach in (120, 40):
        weight = cv2.GaussianBlur(calm.astype("f4"), (0, 0), reach)
        gap = cv2.GaussianBlur(np.where(calm, base - add, 0).astype("f4"), (0, 0), reach)
        add = add + gap / (weight + 0.03)
    return np.clip(add, 0, 255)


def look_under_clouds(base, img, both):
    """Swap in the other camera's view where the main one shows a cloud.

    The satellite looked forward and back, so a cloud hides a different patch of
    ground in each view. Both views are real photos from the same pass. A swap never
    makes a pixel brighter, because that would bring in a cloud from the other view.
    """
    cloud = both & (base > cloud_floor(base, both)) & (base - img > 30)
    cloud = cv2.morphologyEx(cloud.astype("u1"), cv2.MORPH_OPEN, np.ones((5, 5), "u1"))
    cloud = cv2.dilate(cloud, np.ones((13, 13), "u1")) * both
    w = cv2.GaussianBlur(cloud.astype("f4"), (0, 0), 4) * both
    return base * (1 - w) + np.minimum(img, base) * w, float(cloud.mean())


def blend(seen, ok):
    """Return the weight of the main picture, which fades out toward its edge.

    Two wide strips can overlap by less than FEATHER. Then the fade fits into the
    overlap, because a fade that stops early leaves a thin line.
    """
    inner, other = (cv2.distanceTransform(m.astype("u1"), cv2.DIST_L2, 5) for m in (seen, ok))
    wide = np.clip(inner + other, 1, FEATHER)
    return np.where(ok, np.clip(inner / wide, 0, 1), 1) * seen


def even(a, seen):
    """Soften haze and slow brightness change, and keep the texture."""
    top = np.percentile(a[seen], 92)
    b = np.where(seen, np.minimum(a, top), 0).astype("f4")
    weight = cv2.GaussianBlur(seen.astype("f4"), (0, 0), 110) + 1e-3
    slow = cv2.GaussianBlur(b, (0, 0), 110) / weight
    return np.clip(a - 0.75 * (slow - slow[seen].mean()), 0, 255)


def merge(place):
    folder = ROOT / "data" / "aligned" / place
    base = seen = None
    used = []
    for frame in FRAMES[place]:
        report = json.loads((folder / f"{frame}.json").read_text())
        img, ok = load_strip(folder, frame)
        if base is None:
            base, seen = img, ok
            used.append(report)
            continue
        if META[frame]["date"][:4] != META[used[0]["frame"]]["date"][:4]:
            continue
        img = level(img, base, ok & seen)
        clearer, swapped = look_under_clouds(base, img, ok & seen)
        gain = ok & ~seen
        if gain.mean() < 0.001 and swapped < 0.002:
            continue
        base = clearer
        w = blend(seen, ok)
        base = np.where(seen | ok, base * w + img * (1 - w), 0)
        seen = seen | ok
        used.append(report)
    return base, seen, used


def tone(a, seen, soft=False):
    """Stretch the contrast. The soft stretch is for a place with bright hills, which would turn white."""
    lo, hi = np.percentile(a[seen], (0.5, 99.9 if soft else 99.5))
    z = (np.clip((a - lo) / (hi - lo), 0, 1) * 255).astype("u1")
    z = cv2.createCLAHE(clipLimit=1.3 if soft else 1.7, tileGridSize=(5, 4)).apply(z)
    return np.where(seen, z, 0).astype("u1")


def shifts(pic, ref, reach):
    """Search this many pixels each way for every patch of the check picture."""
    pad = reach + 15
    wide = cv2.copyMakeBorder(pic, pad, pad, pad, pad, cv2.BORDER_CONSTANT)
    m = match(flatten(ref, 30), flatten(wide, 30), lambda x, y: (x + pad, y + pad), 40, reach, 30, 0.4, clear_by=0.12)
    return m, np.hypot(m[:, 2] - pad - m[:, 0], m[:, 3] - pad - m[:, 1]) * CONFIG["pixel_m"]


def leftover(pic, place):
    """Measure the shift against the check picture with fresh patches.

    A patch that moved farther than the search reaches would go missing without a
    trace. So a second search reaches 1 km, and near_share tells how much of the
    picture lies within 1.5 km of a patch.
    """
    ref = np.asarray(Image.open(ROOT / "data" / "open" / place / f"{CHECK}.png").convert("L"))
    m, d = shifts(pic, ref, 25)
    if len(m) < 25:
        return None
    _, far = shifts(pic, ref, 100)
    near = np.zeros(pic.shape, "u1")
    for x, y in m[:, :2].astype(int):
        cv2.circle(near, (int(x), int(y)), 150, 1, -1)
    return {
        "patches": len(m),
        "median_m": round(float(np.median(d))),
        "p80_m": round(float(np.percentile(d, 80))),
        "wide_median_m": round(float(np.median(far))),
        "near_share": round(float(near.mean()), 2),
    }


def place_box(place):
    t, w, h = grid(place)
    px = CONFIG["pixel_m"]
    xs, ys = [t.c, t.c + w * px, t.c + w * px, t.c], [t.f, t.f, t.f - h * px, t.f - h * px]
    lon, lat = transform(CONFIG["crs"], "EPSG:4326", xs, ys)
    return [[round(a, 5), round(b, 5)] for a, b in zip(lon, lat, strict=True)]


def waits_for_story(folder):
    """A new place waits for its story. A rebuild keeps the mark as it is."""
    note = folder / "place.json"
    return not note.exists() or json.loads(note.read_text()).get("story", True) is False


def write_index():
    """List the places that the site shows. A place without a story waits outside the list."""
    files = [SITE / p["id"] / "place.json" for p in CONFIG["places"]]
    every = [json.loads(f.read_text()) for f in files if f.exists()]
    done = [p for p in every if p.get("story", True)]
    (SITE / "index.json").write_text(json.dumps(done, separators=(",", ":")) + "\n")


def main():
    want = set(sys.argv[1:])
    if want == {"--index"}:
        return write_index()
    for place in CONFIG["places"]:
        pid = place["id"]
        if want and pid not in want:
            continue
        base, seen, used = merge(pid)
        pic = tone(even(base, seen), seen, place.get("soft", False))
        check = leftover(pic, pid)
        if check is None:
            sys.exit(f"{pid}: too few patches match the {CHECK} picture, so nothing shows how well the photo is placed")
        out = SITE / pid
        out.mkdir(parents=True, exist_ok=True)
        Image.fromarray(pic).save(out / "then.webp", quality=80, method=6)
        stops = [
            {
                "id": "then",
                "file": "then.webp",
                "date": META[used[0]["frame"]]["date"],
                "satellite": "KH-9 HEXAGON",
                "source": "spy",
                "photos": [r["frame"] for r in used],
                "native_m": used[0].get("detail_m", 10),
            }
        ]
        for row in json.loads((ROOT / "data" / "open" / pid / "scenes.json").read_text()):
            src = Image.open(ROOT / "data" / "open" / pid / f"{row['period']}.png")
            src.save(out / f"{row['period']}.webp", quality=80, method=6)
            keep = {k: row[k] for k in ("date", "satellite", "native_m")}
            source = "landsat" if row["native_m"] == 30 else "sentinel"
            stops.append(
                {"id": row["period"], "file": f"{row['period']}.webp", "source": source, "photos": row["scenes"], **keep}
            )
        info = {
            "id": pid,
            "name": place["name"],
            "width": CONFIG["width"],
            "height": CONFIG["height"],
            "pixel_m": CONFIG["pixel_m"],
            "corners": place_box(place),
            "stops": stops,
            "spy_cover": round(float(seen.mean()), 3),
            "check_2001": check,
        }
        if waits_for_story(out):
            info["story"] = False
        (out / "place.json").write_text(json.dumps(info, indent=1) + "\n")
        Image.fromarray(pic).resize((320, 240), Image.LANCZOS).save(out / "thumb.webp", quality=74, method=6)
        sizes = {f.name: f.stat().st_size // 1000 for f in sorted(out.glob("*.webp"))}
        print(pid, "photos", len(used), "cover", info["spy_cover"], "check", check, "kB", sizes)
    write_index()


if __name__ == "__main__":
    main()
