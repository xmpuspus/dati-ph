"""Build the old picture of a place from one Landsat MSS day of the 1970s.

The free previews of the spy photos are blank in the Visayas, so these places use Landsat 1
to 3. The Planetary Computer serves the scenes (Level 1) without a login. The sensor saw
about 80 m of ground at a time, and the files store pixels of 60 m. The picture comes from
one day.

A place in places.json names its scene in "mss". The other places keep their spy photo, and
this script skips them. merge.py puts the picture on the site.

Usage: old_landsat.py [place ...]
"""

import json
import re
import sys
import urllib.error
from datetime import date

import cv2
import fetch_open
import numpy as np
from PIL import Image

ITEMS = "https://planetarycomputer.microsoft.com/api/stac/v1/collections/landsat-c2-l1/items/"
SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l1"
BANDS = ("red", "green", "nir08")
# The name of a scene holds its satellite, place, day and quality, as in LM01_L1TP_122053_19730126_02_T2.
SCENE = re.compile(r"LM0([1-3])_L1[A-Z]{2}_[0-9]{6}_(19[78][0-9]{5})_02_T[12]")
STORE = re.compile(r"https://landsateuwest\.blob\.core\.windows\.net/landsat-c2/[A-Za-z0-9_./-]{1,300}")
JUMP = 10  # stored numbers: how far a red line stands above the rows beside it
RUN = 5  # a line has this many such pixels within 11 columns, and a roof has fewer
REACH = 2  # rows; a line is at most two pixels thick


def rows_beside(band, step):
    """Return the band as it is `step` rows above and `step` rows below."""
    pad = np.pad(band.astype("f4"), ((step, step), (0, 0)), mode="edge")
    return pad[: -2 * step], pad[2 * step :]


def jump(band):
    """Tell how far each pixel stands above both the row above and the row below."""
    return band - np.maximum(*rows_beside(band, REACH))


def red_lines(red, green, nir):
    """Mark the detector lines: a run of pixels that jumps in red alone, sideways along the scan."""
    high = jump(red)
    others = np.maximum(np.abs(jump(green)), np.abs(jump(nir)))
    alone = (high > JUMP) & (others < high / 2)
    # A scan line lies a little tilted on the map, so the box is three rows high.
    near = cv2.boxFilter(alone.astype("f4"), -1, (11, 3), normalize=False, borderType=cv2.BORDER_CONSTANT)
    line = alone & (near >= RUN)
    # A pixel inside a line can jump less than its ends do.
    closed = cv2.morphologyEx(line.astype("u1"), cv2.MORPH_CLOSE, np.ones((1, 5), "u1")) > 0
    return line | (closed & (high > JUMP / 2))


def from_good_rows(red, bad):
    """Return the mean of the nearest rows above and below that hold no line."""
    good = np.where(bad, np.nan, red.astype("f4"))
    fill = np.full(red.shape, np.nan, "f4")
    for step in range(REACH, REACH + 4):
        above, below = rows_beside(good, step)
        fill = np.where(np.isnan(fill), (above + below) / 2, fill)
    return np.where(np.isnan(fill), red, fill)


def mend_lines(red, green, nir):
    """Give each line pixel the mean of the nearest good rows. Return the red band and the changed pixels."""
    bad = red_lines(red, green, nir)
    level = np.maximum(np.abs(jump(green)), np.abs(jump(nir))) <= JUMP
    # A line fades out at its ends and its edges, and it can leave a dark stub. Grow along it.
    for _ in range(6):
        off = red - from_good_rows(red, bad)
        beside = cv2.dilate(bad.astype("u1"), np.ones((3, 5), "u1")) > 0
        bad = bad | (beside & level & (np.abs(off) > JUMP))
    out = np.where(bad, np.round(from_good_rows(red, bad)), red).astype(red.dtype)
    return out, out != red


def stretch(band):
    """The same stretch as fetch_open.picture: 1 to 99.3 percentile, then gamma."""
    lo, hi = np.percentile(band[band > 0], (1, 99.3))
    return np.clip((band.astype("f4") - lo) / max(hi - lo, 1), 0, 1) ** 0.72


def colours(red, green, nir):
    """Mix the three bands into green ground and dark water. MSS has no blue band."""
    r, g, n = (stretch(b) for b in (red, green, nir))
    rgb = np.stack([r, 0.75 * g + 0.25 * n, np.clip(0.95 * g - 0.1 * n, 0, 1)], -1)
    return (rgb * 255).astype("u1")


def scene_facts(place):
    """Read the day and the satellite from the name of a place's scene, or stop. The name becomes part of an address."""
    mss = place["mss"]
    try:
        satellite, day = SCENE.fullmatch(mss).groups()
        day = date.fromisoformat(day).isoformat()
    except (TypeError, AttributeError, ValueError):  # no text, another name, or a day that no calendar has
        sys.exit(f'{place["id"]}: "mss" in places.json is {mss!r:.60}, and that is no scene of Landsat 1 to 3')
    return {"date": day, "satellite": f"landsat-{satellite}", "scenes": [mss], "native_m": 60}


def scene(place):
    """Return the archive's record of a place's scene, or stop. Only the archive's own store may get the token."""
    try:
        f = fetch_open.get_json(ITEMS + place["mss"])
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        sys.exit(f'{place["id"]}: the archive has no scene {place["mss"]}. Check "mss" in places.json.')
    whole = fetch_open.fits(f, {"id": str, "assets": dict}) and f["id"] == place["mss"]
    bands = [f["assets"].get(name) for name in BANDS] if whole else [None]
    if not all(fetch_open.fits(band, {"href": str}) and STORE.fullmatch(band["href"]) for band in bands):
        sys.exit(f"{place['id']}: the archive sent a wrong record for {place['mss']}")
    return f


def picture(place, token):
    """Return the old picture of a place on its grid, and the facts of its scene."""
    facts = scene_facts(place)
    f = scene(place)
    stored = {name: fetch_open.own_grid(f, name, place, token) for name in BANDS}
    red, changed = mend_lines(*(stored[name][0] for name in BANDS))
    at, crs = stored["red"][1:]
    bands = [fetch_open.lay(red if name == "red" else stored[name][0], at, crs, place) for name in BANDS]
    valid = float(np.min(bands, axis=0).astype(bool).mean())
    if valid < fetch_open.MIN_VALID:
        sys.exit(f"{place['id']}: {place['mss']} covers only {valid:.0%} of the box")
    # Count the changed pixels that a visitor can see, on the satellite's own grid.
    seen = fetch_open.lay(changed.astype("u1") * 200, at, crs, place) > 100
    west, south, east, north = fetch_open.bounds(place)
    rows, cols = np.nonzero(changed)
    x, y = at * (cols + 0.5, rows + 0.5)
    return colours(*bands), {
        **facts,
        "mended_pixels": int(((x > west) & (x < east) & (y > south) & (y < north)).sum()),
        "mended_share": round(float(seen.mean()), 5),
        "valid_share": round(valid, 3),
        "ground": fetch_open.ground(place),
    }


def main():
    want = set(sys.argv[1:])
    places = [p for p in fetch_open.CONFIG["places"] if "mss" in p and (not want or p["id"] in want)]
    token = fetch_open.get_json(SAS)["token"] if places else None
    for place in places:
        img, facts = picture(place, token)
        folder = fetch_open.OUT / place["id"]
        folder.mkdir(parents=True, exist_ok=True)
        Image.fromarray(img).save(folder / "then.png")
        (folder / "then.json").write_text(json.dumps(facts, indent=1) + "\n")
        print(place["id"], *(f"{k}={v}" for k, v in facts.items()))


if __name__ == "__main__":
    main()
