"""Merge the aligned strips of each place into one picture and write the site's files.

The first frame in frames.json is the main picture. The others only fill the parts
that it does not reach. The last step measures the leftover shift against the 2001
picture, which the fit never used. A place that fails this test keeps the files that
it has on the site. The others go on, and the run ends with exit code 1.

A place with "mss" in places.json has no strips. Its old picture is the then.png of old_landsat.py.

A new place gets "story": false in its place.json, and index.json leaves it out. When its story exists, remove that line and run --index.

Usage: merge.py [place ...] or merge.py --index
"""

import json
import sys

import cv2
import numpy as np
from fetch_open import (
    CONFIG,
    FACTS,
    NUMBER,
    ROOT,
    damaged,
    fits,
    grid,
    ground,
    pixel_m,
    read_json,
    size_of,
    swap_in,
    webp,
    window,
)
from old_landsat import scene_facts
from PIL import Image
from rasterio.warp import transform
from register import flatten, load_strip, match, strips

FRAMES = json.loads((ROOT / "pipeline" / "frames.json").read_text())["places"]
META = strips()
SITE = ROOT / "app" / "public" / "scenes"
FEATHER = 60
CHECK = "2001"  # register.py never fits to this picture
LIGHT_LAND = 90  # grey level
CAST = 0.1  # share of the picture that is magenta before the colours change
MAX_MEDIAN_M = 50  # the largest typical gap that the site shows
MAX_DIFFER_M = 10  # between the typical gaps of the near and the far search
MIN_COVER = 0.99  # share of the picture that the old photo must cover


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
    """Swap in another photo from the same day where the main one shows a cloud.

    Most places have a photo from each camera. One camera looked forward and one looked
    back, so a cloud hides a different patch of ground in each photo. A swap never makes
    a pixel brighter, because that would bring in a cloud from the other photo.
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


def land_mask(ref):
    """Mark the ground with texture in the check picture. Open water is smooth, and land is not."""
    grey = cv2.cvtColor(ref, cv2.COLOR_RGB2GRAY)
    small = cv2.resize(grey, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA).astype("f4")
    spread = np.sqrt(np.maximum(cv2.blur(small * small, (7, 7)) - cv2.blur(small, (7, 7)) ** 2, 0))
    land = cv2.medianBlur((spread > 5).astype("u1"), 5)
    return cv2.resize(land, grey.shape[::-1], interpolation=cv2.INTER_NEAREST) > 0


def lift_land(picture, ref):
    """Lighten a picture until the middle grey level of its land reaches LIGHT_LAND.

    Without this step, the land in most of the newest pictures is about half as light
    as in the old photo beside it. Dark sea does not count.
    """
    land = float(np.median(np.asarray(picture.convert("L"))[land_mask(ref)]))
    if land >= LIGHT_LAND:
        return picture
    gamma = np.log(LIGHT_LAND / 255) / np.log(max(land, 1) / 255)
    return picture.point([round(255 * (v / 255) ** max(gamma, 0.6)) for v in range(256)] * 3)


def magenta(a):
    """Mark where red and blue both stand above green. No ground looks like that."""
    a = cv2.GaussianBlur(np.asarray(a, "f4"), (0, 0), 1.5)
    return (a[..., 0] > a[..., 1] + 8) & (a[..., 2] > a[..., 1] + 6)


def less_magenta(picture):
    """Take the magenta cast off the bare ground and the towns of a picture that has much of it.

    fetch_open.py stretches each band by itself. Where the darkest ground is green,
    as a lake or a forest is, the stretch takes too much from the green band. So the
    towns, which are grey in the satellite's own numbers, turn magenta.
    """
    a = np.asarray(picture, "f4")
    if magenta(a).mean() < CAST:
        return picture
    half = np.maximum(np.minimum(a[..., 0], a[..., 2]) - a[..., 1], 0)[..., None] / 2
    return Image.fromarray(np.round(a + half * (-1, 1, -1)).astype("u1"))


def open_picture(folder, period, lift=False):
    """Return an open satellite picture with the colours that the site shows.

    The newest picture always gets lighter land. With lift, the older ones do too. A place needs
    that where many clouds stretch its Landsat pictures, because the land then comes out near black.
    """
    picture = less_magenta(Image.open(folder / f"{period}.png").convert("RGB"))
    if period != "now" and not lift:
        return picture
    if period == "now" and lift:
        check = open_picture(folder, CHECK, lift)  # land near black shows no texture, so land_mask would miss it
    else:
        check = Image.open(folder / f"{CHECK}.png").convert("RGB")
    return lift_land(picture, np.asarray(check))


def shifts(pic, ref, reach):
    """Search this many pixels each way for every patch of the check picture. Return the gaps in pixels."""
    pad = reach + 15
    wide = cv2.copyMakeBorder(pic, pad, pad, pad, pad, cv2.BORDER_CONSTANT)
    m = match(flatten(ref, 30), flatten(wide, 30), lambda x, y: (x + pad, y + pad), 40, reach, 30, 0.4, clear_by=0.12)
    return m, np.hypot(m[:, 2] - pad - m[:, 0], m[:, 3] - pad - m[:, 1])


def leftover(pic, place):
    """Measure the shift against the check picture with fresh patches.

    A patch that moved farther than the search reaches would go missing without a
    trace. So a second search reaches 1 km, and near_share tells how much of the
    picture lies within 1.5 km of a patch. These are 100 and 150 pixels, so with
    pixels of 20 m they are 2 km and 3 km.
    """
    px = pixel_m(place)
    ref = np.asarray(Image.open(ROOT / "data" / "open" / place["id"] / f"{CHECK}.png").convert("L"))
    m, d = shifts(pic, ref, 25)
    if len(m) < 25:
        return None
    _, far = shifts(pic, ref, 100)
    d, far = d * px, far * px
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


def refusal(check):
    """Return why the test of a photo keeps it off the site, or None."""
    if check is None:
        return f"too few patches match the {CHECK} picture, so nothing shows how well the photo is placed"
    if check["median_m"] > MAX_MEDIAN_M:
        return f"the typical gap is {check['median_m']} m, and the limit is {MAX_MEDIAN_M} m"
    differ = abs(check["wide_median_m"] - check["median_m"])
    if differ > MAX_DIFFER_M:
        return f"the typical gaps of the two searches differ by {differ} m, and the limit is {MAX_DIFFER_M} m"
    return None


def still_fits(file, row, place, period):
    """Tell whether a saved later picture shows the ground and the day of its place."""
    want = {"window": window(place, period), "row": row}
    return read_json(file.with_suffix(".json"), dict) == want and size_of(file) == ground(place)["size"]


def later_pictures(place, lift):
    """Return the facts and the picture of each later period of a place."""
    folder, known = ROOT / "data" / "open" / place["id"], {p["id"]: p for p in CONFIG["periods"]}
    path = folder / "scenes.json"
    rows = read_json(path, list)
    for number, row in enumerate(rows, 1):
        if not fits(row, FACTS) or row["period"] not in known:
            damaged(path, f"row {number}")
        file = folder / f"{row['period']}.png"
        if not file.with_suffix(".json").exists():
            # The note goes first and comes back last, so a download that stopped halfway leaves a new picture without one.
            sys.exit(f"{file.name} has no note about its day. Run fetch_open.py {place['id']} again.")
        if not still_fits(file, row, place, known[row["period"]]):
            sys.exit(f"{file.name} does not fit places.json. Run fetch_open.py {place['id']} again.")
    return [(row, open_picture(folder, row["period"], lift)) for row in rows]


def place_box(place):
    t, w, h = grid(place)
    px = pixel_m(place)
    xs, ys = [t.c, t.c + w * px, t.c + w * px, t.c], [t.f, t.f, t.f - h * px, t.f - h * px]
    lon, lat = transform(CONFIG["crs"], "EPSG:4326", xs, ys)
    return [[round(a, 5), round(b, 5)] for a, b in zip(lon, lat, strict=True)]


def waits_for_story(folder):
    """A new place waits for its story. A rebuild keeps the mark as it is."""
    note = folder / "place.json"
    return not note.exists() or json.loads(note.read_text()).get("story", True) is False


def index_with(files):
    """List the places that the site shows, with these new files in it. A place without a story waits outside the list."""
    every = [SITE / p["id"] / "place.json" for p in CONFIG["places"]]
    every = [json.loads(files.get(f) or f.read_bytes()) for f in every if f in files or f.exists()]
    done = [p for p in every if p.get("story", True)]
    return (json.dumps(done, separators=(",", ":")) + "\n").encode()


def write_index():
    (SITE / "index.json").write_bytes(index_with({}))


def check_cover(cover):
    if cover < MIN_COVER:
        sys.exit(f"the old photo covers only {cover:.2%} of the picture, and the limit is {MIN_COVER:.0%}")


def spy_photo(place):
    """Join the strips of a place. Return the photo, the share of the picture that it covers, and its facts."""
    base, seen, used = merge(place["id"])
    cover = float(seen.mean())
    check_cover(cover)
    pic = tone(even(base, seen), seen, place.get("soft", False))
    facts = {
        "date": META[used[0]["frame"]]["date"],
        "satellite": "KH-9 HEXAGON",
        "source": "spy",
        "photos": [r["frame"] for r in used],
        "native_m": used[0].get("detail_m", 10),
    }
    return Image.fromarray(pic), cover, facts


def landsat_photo(place):
    """Read the old picture that old_landsat.py made. Return the same three things as spy_photo."""
    folder = ROOT / "data" / "open" / place["id"]
    note, scene = read_json(folder / "then.json", dict), scene_facts(place)
    again = f"Run old_landsat.py {place['id']} again."
    if any(note.get(k) != v for k, v in scene.items()):
        sys.exit(f"then.json does not describe {place['mss']}. {again}")
    if not fits(note, {"valid_share": NUMBER}) or not 0 <= note["valid_share"] <= 1:
        sys.exit(f"then.json is damaged at valid_share. {again}")
    if note.get("ground") != ground(place) or size_of(folder / "then.png") != ground(place)["size"]:
        sys.exit(f"then.png does not show the ground that places.json names. {again}")
    check_cover(note["valid_share"])
    keep = {k: scene[k] for k in ("date", "satellite")}
    facts = {**keep, "source": "landsat", "photos": scene["scenes"], "native_m": scene["native_m"]}
    return Image.open(folder / "then.png").convert("RGB"), note["valid_share"], facts


def finish(place):
    """Return the new files of a place and a line about it, or stop with the reason. Nothing is written yet."""
    pid, old_landsat = place["id"], "mss" in place
    photo, cover, facts = landsat_photo(place) if old_landsat else spy_photo(place)
    check = leftover(np.asarray(photo.convert("L")), place)
    if why := refusal(check):
        sys.exit(why)
    out = SITE / pid
    files = {out / "then.webp": webp(photo, 80), out / "thumb.webp": webp(photo.resize((320, 240), Image.LANCZOS), 74)}
    stops = [{"id": "then", "file": "then.webp", **facts}]
    for row, picture in later_pictures(place, lift=old_landsat):
        files[out / f"{row['period']}.webp"] = webp(picture, 80)
        keep = {k: row[k] for k in ("date", "satellite", "native_m")}
        source = "landsat" if row["native_m"] == 30 else "sentinel"
        stops.append({"id": row["period"], "file": f"{row['period']}.webp", "source": source, "photos": row["scenes"], **keep})
    info = {
        "id": pid,
        "name": place["name"],
        "width": CONFIG["width"],
        "height": CONFIG["height"],
        "pixel_m": pixel_m(place),
        "corners": place_box(place),
        "stops": stops,
        "spy_cover": round(cover, 3),
        "check_2001": check,
    }
    if waits_for_story(out):
        info["story"] = False
    sizes = {path.name: len(data) // 1000 for path, data in sorted(files.items())}
    files[out / "place.json"] = (json.dumps(info, indent=1, ensure_ascii=False) + "\n").encode()
    files[SITE / "index.json"] = index_with(files)
    return files, f"{pid} photos {len(facts['photos'])} cover {info['spy_cover']} check {check} kB {sizes}"


def main():
    want = set(sys.argv[1:])
    if want == {"--index"}:
        return write_index()
    failed = []
    for place in CONFIG["places"]:
        if want and place["id"] not in want:
            continue
        try:
            files, line = finish(place)
            swap_in(files)
            print(line)
        except SystemExit as e:
            failed.append(f"{place['id']}: {e}")
        except Exception as e:  # noqa: BLE001 -- one bad place must not stop the others
            failed.append(f"{place['id']}: {type(e).__name__}: {e}")
    if failed:
        sys.exit("\n".join(["These places did not go to the site:", *failed]))


if __name__ == "__main__":
    main()
