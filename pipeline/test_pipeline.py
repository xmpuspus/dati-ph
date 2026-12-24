"""Tests for the picture build. They use made-up pictures and the files in the site, and no network."""

import io
import json
import re
import shutil
import subprocess
from pathlib import Path

import align_all
import cv2
import fetch_open
import game_today
import get_spy
import merge
import numpy as np
import pytest
import rasterio
import register
from fetch_open import CONFIG, ROOT, covers
from merge import CHECK
from photo_index import row
from PIL import Image
from rasterio.errors import RasterioIOError
from register import agree, drop_lines, flatten, held_out_error, match

SCENES = ROOT / "app" / "public" / "scenes"
PLACES = [p["id"] for p in CONFIG["places"]]


def ground(h=500, w=700, seed=3):
    noise = np.random.default_rng(seed).random((h, w)).astype("f4")
    return cv2.normalize(cv2.GaussianBlur(noise, (0, 0), 5), None, 20, 230, cv2.NORM_MINMAX)


def test_match_finds_a_known_shift():
    a = ground()
    wide = cv2.warpAffine(a, np.array([[1, 0, 9], [0, 1, -6]], "f4"), (700, 500), borderMode=cv2.BORDER_REFLECT)
    m = match(flatten(a, 20), flatten(wide, 20), lambda x, y: (x, y), 32, 15, 40, 0.5)
    assert len(m) > 40
    assert np.median(m[:, 2] - m[:, 0]) == 9
    assert np.median(m[:, 3] - m[:, 1]) == -6


def test_a_flat_picture_gives_no_match():
    flat = np.full((400, 400), 120, "f4")
    assert len(match(flatten(flat, 20), flatten(flat, 20), lambda x, y: (x, y), 32, 15, 40, 0.3)) == 0


def test_agree_drops_false_matches_and_the_error_uses_unseen_ones():
    rng = np.random.default_rng(1)
    xy = rng.uniform((60, 60), (1780, 1320), (400, 2))
    to = xy * 1.01 + 700 + rng.normal(0, 1.5, (400, 2))
    to[:120] += rng.uniform(-300, 300, (120, 2))
    m = np.column_stack([xy, to, np.ones(400)])
    kept, _ = agree(m, 2, 40, 6)
    assert 260 <= len(kept) <= 300
    assert np.median(held_out_error(kept, 2)) < 4


def test_random_matches_do_not_pass_as_an_alignment():
    rng = np.random.default_rng(2)
    m = np.column_stack([rng.uniform(0, 1300, (300, 2)), rng.uniform(0, 1300, (300, 2)), np.ones(300)])
    kept, _ = agree(m, 3, 12, 5)
    assert len(kept) < 100


def test_drop_lines_fills_a_thin_dark_line():
    a = ground().copy()
    clean = a.copy()
    a[:, 300:302] -= 25
    fixed = drop_lines(a)
    assert abs(np.median(fixed[:, 300] - clean[:, 300])) < 4


def test_the_film_edge_does_not_count_as_ground():
    aft = np.full((1840, 900), 130, "f4")
    aft[:28], aft[28:80], aft[80:94], aft[1820:] = 252, 66, 176, 0
    forward = np.full((1840, 900), 60, "f4")
    forward[:101] = 0
    for strip, start, end in ((aft, 94, 1820), (forward, 101, 1840)):
        first, last = register.film_rows(strip + ground(1840, 900) / 50)
        assert start < first <= start + 25
        assert end - 25 <= last < end


def test_the_faint_rim_of_a_wide_strip_does_not_count_as_ground():
    film = np.full((1840, 900), 142, "f4")
    film[:36], film[36:56], film[1781:] = 75, 160, 0
    first, last = register.film_rows(film + ground(1840, 900) / 50, swung=True)
    assert 56 <= first <= 66
    assert 1772 <= last < 1780, "neighbour strips overlap by a few rows only, so keep the clean end"


def scanned(h=1840, w=3000, step=-5):
    """Make a strip as the scanner does: a tone step and a thin line every 725 columns."""
    clean = 120 + ground(h, w) / 8
    clean[:, 1700:] -= 18  # a ridge that runs straight down the strip, with a bright crest
    clean[:, 1698:1700] += 12
    at = np.arange(323, w, 725)
    x = np.arange(w)
    shade = -step * ((x - 323) % 725 / 725 - 0.5)
    film = clean + shade
    for j in at:
        film[:, j - 1 : j + 1] -= 9
    return clean, film.astype("f4"), at


def test_the_clean_up_removes_scan_joins_and_keeps_a_ridge():
    clean, film, at = scanned()
    out = register.clean(film.copy())
    off = np.median(out - clean, axis=0)
    ridge = np.abs(out - film)[:, 1690:1710]
    assert ridge.max() < 4, "the ridge keeps its shape"
    assert np.ptp(ridge) < 1
    for j in at[1:-1]:
        assert abs(off[j + 10 : j + 40].mean() - off[j - 40 : j - 10].mean()) < 0.6
        assert np.abs(off[j - 6 : j + 6]).max() < 3
    assert abs(off[1000:1300].mean() - off[2450:2750].mean()) < 1, "no drift along the strip"


def merge_strips(folder, monkeypatch, *strips):
    """Save made-up strips as the aligned files of one place, and merge them."""
    names = [f"F{i}" for i in range(len(strips))]
    monkeypatch.setattr(merge, "ROOT", folder)
    monkeypatch.setattr(merge, "FRAMES", {"spot": names})
    monkeypatch.setattr(merge, "META", {n: {"date": "1984-02-20"} for n in names})
    out = folder / "data" / "aligned" / "spot"
    out.mkdir(parents=True)
    for name, (img, ok) in zip(names, strips, strict=True):
        register.save_strip(out, name, img, ok)
        (out / f"{name}.json").write_text(json.dumps({"frame": name}))
    base, seen, used = merge.merge("spot")
    return base, seen, [r["frame"] for r in used]


def blob(shape, x, y, size):
    yy, xx = np.mgrid[0 : shape[0], 0 : shape[1]]
    return np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * size**2)).astype("f4")


def test_the_view_under_a_cloud_leaves_no_hole_in_the_haze(tmp_path, monkeypatch):
    land = ground(700, 900) / 10
    haze = blob(land.shape, 450, 350, 160) * 45
    main = 120 + land + haze
    clean = main.copy()
    main[320:380, 410:490] = 250
    everywhere = np.ones(land.shape, bool)
    out, _, used = merge_strips(tmp_path, monkeypatch, (main, everywhere), (60 + land * 0.6, everywhere))
    assert used == ["F0", "F1"]
    assert abs((out - clean)[330:370, 420:480].mean()) < 8


def test_the_view_under_a_cloud_brings_no_other_cloud(tmp_path, monkeypatch):
    land = 110 + ground(700, 900) / 10
    main, other = land.copy(), land.copy()
    main[300:380, 400:480] = 240
    other[300:380, 484:560] = 240
    everywhere = np.ones(land.shape, bool)
    out, _, used = merge_strips(tmp_path, monkeypatch, (main, everywhere), (other, everywhere))
    assert used == ["F0", "F1"]
    assert (out - land)[320:360, 420:460].mean() < 8, "the cloud is gone"
    assert (out - main).max() < 2, "no pixel gets brighter"


def test_a_filler_strip_joins_without_a_box_on_the_water(tmp_path, monkeypatch):
    land = ground(1100, 900) / 5
    water = np.zeros(land.shape, bool)
    water[:, 300:600] = True
    ok_main, ok_fill = np.zeros(land.shape, bool), np.zeros(land.shape, bool)
    ok_main[300:], ok_fill[:800] = True, True
    main = np.where(water, 110 + land / 10, 40 + 2 * land)
    fill = np.where(water, 15 + land / 10, 90 + land)
    out, seen, _ = merge_strips(tmp_path, monkeypatch, (main, ok_main), (fill, ok_fill))
    assert seen.all()
    rows = out[:, 380:520].mean(1)
    assert abs(rows[200:280].mean() - rows[380:460].mean()) < 12
    assert np.abs(rows[6:] - rows[:-6]).max() < 4


def test_the_blend_fits_into_a_narrow_overlap():
    main, fill = np.zeros((700, 500), bool), np.zeros((700, 500), bool)
    main[:400], fill[380:] = True, True
    w = merge.blend(main, fill)[:, 250]
    assert np.abs(np.diff(w)).max() < 0.1, "20 rows of overlap give 20 small steps"
    assert w[379] == 1 and w[400] == 0
    fill[200:] = True
    inner = cv2.distanceTransform(main.astype("u1"), cv2.DIST_L2, 5)
    assert np.array_equal(merge.blend(main, fill), np.where(fill, np.clip(inner / merge.FEATHER, 0, 1), 1) * main)


def test_a_strip_that_adds_nothing_changes_nothing(tmp_path, monkeypatch):
    main = 120 + ground(700, 900) / 10
    other = main - 60
    main[300:312, 300:312] = 250
    everywhere = np.ones(main.shape, bool)
    out, _, used = merge_strips(tmp_path, monkeypatch, (main, everywhere), (other, everywhere))
    assert used == ["F0"]
    assert np.abs(out - main).max() < 0.02, "the merge also keeps fractions of a grey level"


def test_the_clean_up_leaves_no_line_at_a_plain_step():
    w = 3000
    x = np.arange(w)
    for step in (-5, 8, 12):
        clean = 120 + ground(1840, w, 5) / 6
        film = clean - step * ((x - 323) % 725 / 725 - 0.5)
        out = register.clean(film.astype("f4"))
        near = np.concatenate([np.arange(j - 14, j + 14) for j in (1048, 1773, 2498)])
        off = np.median(out - clean, axis=0)
        assert np.abs(off[near] - np.median(off)).max() < 1.2, f"step {step}"


def test_the_clean_up_measures_each_join_by_itself():
    film = 120 + ground(1840, 3000, 5) / 6
    clean = film.copy()
    for x, step in ((1048, 7), (1773, 10), (2498, 7)):
        film[:, x:] += step
    off = np.median(register.clean(film.astype("f4")) - clean, axis=0)
    for x in (1048, 1773, 2498):
        assert abs(off[x + 8 : x + 20].mean() - off[x - 20 : x - 8].mean()) < 0.8


def test_a_soft_tone_keeps_detail_in_bright_hills():
    a = 45 + ground(1380, 1840) / 20
    hills = np.zeros(a.shape, bool)
    hills[:500, 900:] = True
    a = np.where(hills, a + 20 + ground(1380, 1840, 9) / 7, a).astype("f4")
    seen = np.ones(a.shape, bool)
    plain, soft = merge.tone(a, seen), merge.tone(a, seen, soft=True)
    assert np.mean(plain[hills] > 230) > 0.05
    assert np.mean(soft[hills] > 230) < 0.7 * np.mean(plain[hills] > 230)
    white = plain > 230
    fine = [p.astype("f4") - cv2.GaussianBlur(p.astype("f4"), (0, 0), 6) for p in (plain, soft)]
    assert fine[1][white].std() > 0.9 * fine[0][white].std(), "the brightest ground keeps its fine detail"


def test_the_check_picture_never_guides_the_fit():
    assert CHECK not in register.REFERENCES


def test_a_fold_outside_the_matches_fails():
    x, y = np.meshgrid(np.arange(40, 561, 20), np.arange(40, 1341, 20))
    x, y = x.ravel().astype("f8"), y.ravel().astype("f8")
    m = np.column_stack([x, y, x + 700 - 10 * ((x - 300) / 260) ** 3, y + 700, np.ones(len(x))])
    k = register.fit(m, 3)
    assert register.miss(m, k, 3).max() < 0.1
    assert not register.keeps_shape(k)
    straight = np.column_stack([x, y, x * 1.02 + 700, y + 700, np.ones(len(x))])
    assert register.keeps_shape(register.fit(straight, 3))


def test_a_failed_fit_removes_the_earlier_one(tmp_path, monkeypatch):
    monkeypatch.setattr(register, "ALIGNED", tmp_path)
    old = [tmp_path / "taal" / n for n in ("F1.png", "F1-seen.png", "F1.json")]
    old[0].parent.mkdir()
    for f in old:
        f.write_text("old")
    monkeypatch.setattr(register, "line_up", lambda place, frame: {"ok": False})
    assert register.run({"id": "taal"}, "F1") == {"ok": False}
    assert not any(f.exists() for f in old)


def test_one_list_describes_every_strip_that_a_place_uses():
    known = json.loads((ROOT / "data" / "game" / "frames.json").read_text())
    listed = json.loads((ROOT / "pipeline" / "map_places.json").read_text())["places"]
    used = {f for frames in merge.FRAMES.values() for f in frames} | {f for p in listed for f in p["frames"]}
    for frame in used:
        assert merge.META[frame]["date"] == known[frame]["date"]
        assert register.corners(frame).tolist() == known[frame]["corners"]
        assert register.corners(frame).shape == (4, 2)
        assert known[frame]["preview"].startswith(get_spy.HOST)
    assert not (ROOT / "data" / "spy" / "corners.json").exists(), "a second list can say something else"


def test_the_download_of_the_strips_makes_its_own_folder(tmp_path, monkeypatch):
    asked = []

    def answer(request, timeout):
        asked.append(request.full_url)
        return io.BytesIO(b"\xff\xd8a photo")

    monkeypatch.setattr(get_spy, "SPY", tmp_path / "data" / "spy")
    monkeypatch.setattr(get_spy.urllib.request, "urlopen", answer)
    get_spy.main()
    wanted = {f for frames in merge.FRAMES.values() for f in frames}
    assert {p.stem for p in (tmp_path / "data" / "spy").glob("*.jpg")} == wanted
    assert set(asked) == {merge.META[f]["preview"] for f in wanted}


def swung_film(place, corners, shape, scene, east):
    """Shoot made-up ground as the swinging camera does, some pixels away from where the corners say."""
    h, w = shape
    t, _, _ = fetch_open.grid(place)
    x, y = np.meshgrid(np.arange(w), np.arange(h))
    theta = (2 * x / w - 1) * np.radians(30)
    u = (np.tan(theta) / np.tan(np.radians(30)) + 1) / 2
    v = 0.5 + (y / h - 0.5) / (1.36 * np.cos(theta))
    lonlat = register.bilinear(np.array(corners, "f8"), u[::8, ::8], v[::8, ::8])
    e, n = register.transform("EPSG:4326", CONFIG["crs"], lonlat[..., 0].ravel(), lonlat[..., 1].ravel())
    small = u[::8, ::8].shape
    col = ((np.array(e) - t.c) / t.a).reshape(small).astype("f4") + register.MARGIN + east
    row = ((np.array(n) - t.f) / t.e).reshape(small).astype("f4") + register.MARGIN + 60
    at = [cv2.warpAffine(a, np.array([[8, 0, 0], [0, 8, 0]], "f4"), (w, h), borderMode=cv2.BORDER_REPLICATE) for a in (col, row)]
    return cv2.remap(scene, *at, cv2.INTER_LINEAR, borderValue=120).astype("f4")


def test_a_place_can_set_its_own_pixel_size():
    normal = {"id": "made-up", "lon": 121.0, "lat": 15.0}
    wide = {**normal, "pixel_m": 20}
    size = lambda p: (fetch_open.bounds(p)[2] - fetch_open.bounds(p)[0], fetch_open.bounds(p)[3] - fetch_open.bounds(p)[1])
    assert size(normal) == (18400, 13800)
    assert size(wide) == (36800, 27600)
    assert fetch_open.grid(wide)[1:] == fetch_open.grid(normal)[1:], "the picture keeps its number of pixels"
    (west, north), _, (east, south), _ = merge.place_box(wide)
    assert east - west == pytest.approx(2 * (merge.place_box(normal)[2][0] - merge.place_box(normal)[0][0]), abs=2e-3)
    assert (west + east) / 2 == pytest.approx(121, abs=1e-3)
    assert (north + south) / 2 == pytest.approx(15, abs=1e-3)


@pytest.mark.parametrize("size", [None, 0, -10, 1e9, float("nan"), float("inf"), "20", True, [20]])
def test_a_wrong_pixel_size_stops_with_the_name_of_the_place(size):
    place = {"id": "spot", "lon": 121.0, "lat": 15.0, "pixel_m": size}
    for use in (fetch_open.grid, fetch_open.bounds, merge.place_box):
        with pytest.raises(SystemExit, match=r'spot: "pixel_m" in places\.json'):
            use(place)


@pytest.mark.parametrize("size", [10, 20])
def test_the_check_of_a_photo_gives_its_gap_in_metres(size, tmp_path, monkeypatch):
    ref = ground(1380, 1840, 6)
    (tmp_path / "data" / "open" / "spot").mkdir(parents=True)
    Image.fromarray(ref.astype("u1")).save(tmp_path / "data" / "open" / "spot" / f"{CHECK}.png")
    monkeypatch.setattr(merge, "ROOT", tmp_path)
    moved = np.roll(ref, 3, axis=1).astype("u1")
    check = merge.leftover(moved, {"id": "spot", "pixel_m": size})
    assert (check["median_m"], check["wide_median_m"]) == (3 * size, 3 * size)


@pytest.mark.parametrize(("east", "size"), [(150, 10), (-800, 10), (150, 20)])
def test_a_wide_strip_lines_up_through_the_swing_of_the_camera(tmp_path, monkeypatch, east, size):
    monkeypatch.setitem(CONFIG, "width", 1000)
    monkeypatch.setitem(CONFIG, "height", 760)
    real, pixels = register.held_out_error, []
    monkeypatch.setattr(register, "held_out_error", lambda *a: pixels.append(real(*a)) or pixels[-1])
    place = {"id": "far", "lon": 125.9, "lat": 7.0, "pixel_m": size}
    corners = [[124.0, 7.25], [126.6, 7.05], [126.58, 6.8], [123.98, 7.0]]
    scene = ground(760 + 2 * register.MARGIN, 1000 + 2 * register.MARGIN, 12).astype("f4")
    film = swung_film(place, corners, (1840, 14000), scene, east)
    monkeypatch.setattr(register, "film", lambda frame: film.copy())
    monkeypatch.setattr(register, "corners", lambda frame: np.array(corners, "f8"))
    monkeypatch.setattr(register, "ROOT", tmp_path)
    monkeypatch.setattr(register, "ALIGNED", tmp_path / "aligned")
    (tmp_path / "data" / "open" / "far").mkdir(parents=True)
    truth = scene[register.MARGIN : register.MARGIN + 760, register.MARGIN : register.MARGIN + 1000]
    for name in register.REFERENCES:
        Image.fromarray(truth.astype("u1")).save(tmp_path / "data" / "open" / "far" / f"{name}.png")
    report = register.line_up(place, "W1")
    assert report["ok"]
    assert report["median_error_m"] == round(float(np.median(pixels[-1])) * size, 1)
    assert report["median_error_m"] < 2 * size, "the real error stays below two pixels"
    assert size == 10 or report["median_error_m"] > 0, "an error of zero has no unit to check"
    assert report["detail_m"] == 21, "288 km on 14,000 columns"
    img, seen = register.load_strip(tmp_path / "aligned" / "far", "W1")
    assert seen.mean() > 0.95
    assert np.corrcoef(img[seen], truth[seen])[0, 1] > 0.95


HELPED = {"id": "made-up", "lon": 121.0, "lat": 15.0, "helpers": {"STRIP": [0, -700]}}


def test_a_helper_box_lies_the_named_number_of_pixels_away():
    (box,) = fetch_open.helpers(HELPED)
    a, b = fetch_open.grid(HELPED)[0], fetch_open.grid(box)[0]
    assert (b.c - a.c, b.f - a.f) == (0, 7000)
    assert box["id"] != HELPED["id"]
    assert fetch_open.helpers({"id": "plain", "lon": 121.0, "lat": 15.0}) == []


@pytest.mark.parametrize("ok", [True, False])
def test_a_strip_that_fits_on_its_helper_box_moves_into_the_picture(ok, tmp_path, monkeypatch):
    monkeypatch.setattr(register, "ALIGNED", tmp_path)
    h, w = CONFIG["height"], CONFIG["width"]
    img = np.repeat(np.linspace(1, 250, h, dtype="f4")[:, None], w, 1)
    seen = np.zeros((h, w), bool)
    seen[:1000] = True

    def line_up(place, frame):
        assert place["id"] != "made-up", "the fit uses the helper box"
        if not ok:
            return {"place": place["id"], "frame": frame, "ok": False}
        folder = tmp_path / place["id"]
        folder.mkdir(parents=True)
        register.save_strip(folder, frame, img, seen)
        return {"place": place["id"], "frame": frame, "ok": True, "picture_covered": 0.72, "median_error_m": 23.0}

    monkeypatch.setattr(register, "line_up", line_up)
    report = register.run(HELPED, "STRIP")
    assert (report["place"], report["ok"]) == ("made-up", ok)
    if not ok:
        assert not list(tmp_path.glob("made-up/*"))
        return
    got, there = register.load_strip(tmp_path / "made-up", "STRIP")
    assert there[:300].all() and not there[300:].any()
    assert np.allclose(got[:300], img[700:1000], atol=0.02)
    assert report["picture_covered"] == round(300 / h, 3)
    assert json.loads((tmp_path / "made-up" / "STRIP.json").read_text()) == report


def test_the_batch_reports_a_failed_strip(monkeypatch):
    monkeypatch.setattr(align_all, "one", lambda job: (job[1] != "D3C1215-300958A035", "line"))
    monkeypatch.setattr("sys.argv", ["align_all.py", "taal"])
    assert align_all.main() == 1
    monkeypatch.setattr("sys.argv", ["align_all.py", "manila"])
    assert align_all.main() == 0


def scene(x0, y0, x1, y1):
    return {"geometry": {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}}


@pytest.mark.parametrize(
    ("items", "whole"),
    [
        ([scene(0, 0, 10, 10)], True),
        ([scene(0, 0, 5, 10)], False),
        ([scene(0, 0, 5, 10), scene(4, 0, 10, 10)], True),
        ([scene(0, 0, 4, 10), scene(6, 0, 10, 10)], False),
        ([], False),
    ],
)
def test_covers_needs_the_whole_box(items, whole):
    assert covers(items, (2, 2, 8, 8)) is whole


def found(day, ring, cloud=5):
    props = {"datetime": f"{day}T02:00:00Z", "eo:cloud_cover": cloud}
    return {"id": day, "properties": props, "geometry": {"type": "Polygon", "coordinates": [ring]}}


def test_the_search_follows_the_next_page_by_its_address(monkeypatch):
    world = [[100, 0], [140, 0], [140, 30], [100, 30], [100, 0]]
    corner = [[100, 0], [101, 0], [101, 1], [100, 1], [100, 0]]
    link = {"rel": "next", "href": "https://example.org/page2"}
    pages = {"https://example.org/page2": {"features": [found("1990-02-02", world)]}}
    first = {"features": [found("1990-01-01", corner)], "links": [link]}
    monkeypatch.setattr(fetch_open, "get_json", lambda url, body=None: pages.get(url, first))
    period = {"source": "landsat", "from": "1990-01-01", "to": "1990-12-31"}
    assert [d for d, _ in fetch_open.candidates(CONFIG["places"][0], period)] == ["1990-02-02"]


def pass_over(name, sat, ring, cloud=5):
    f = found("2026-11-17", ring, cloud)
    f["id"], f["properties"]["platform"] = name, sat
    return f


def search_with(monkeypatch, *features):
    monkeypatch.setattr(fetch_open, "get_json", lambda url, body=None: {"features": list(features)})
    period = {"source": "sentinel", "from": "2026-01-01", "to": "2026-12-31"}
    return [(day, [f["id"] for f in items]) for day, items in fetch_open.candidates(CONFIG["places"][0], period)]


def box_ring(x0, y0, x1, y1):
    return scene(x0, y0, x1, y1)["geometry"]["coordinates"][0]


def test_two_satellites_on_one_day_do_not_mix(monkeypatch):
    left, right = box_ring(100, 0, 120.35, 30), box_ring(120.3, 0, 140, 30)
    got = search_with(
        monkeypatch,
        pass_over("a1", "sentinel-2a", left),
        pass_over("b1", "sentinel-2b", left, 9),
        pass_over("a2", "sentinel-2a", right),
        pass_over("b2", "sentinel-2b", right, 9),
    )
    assert got == [("2026-11-17", ["a1", "a2"]), ("2026-11-17", ["b1", "b2"])]


def test_one_scene_that_holds_the_whole_box_comes_alone(monkeypatch):
    world, left = box_ring(100, 0, 140, 30), box_ring(100, 0, 120.35, 30)
    got = search_with(monkeypatch, pass_over("part", "sentinel-2b", left, 1), pass_over("whole", "sentinel-2b", world, 9))
    assert got == [("2026-11-17", ["whole"])]


def test_a_second_scene_joins_without_an_edge():
    ground_dn = (ground(400, 600) * 10 + 500).astype("f4")
    first, second = ground_dn.copy(), ground_dn * 0.7 + 900
    first[:, 460:] = 0
    second[:, :180] = 0
    out = fetch_open.join([second.astype("u2"), first.astype("u2")]).astype("f4")
    off = out - ground_dn
    assert np.abs(off).max() < 12, "the smaller scene takes the level of the larger one"
    assert abs(off[:, 450:460].mean() - off[:, 460:470].mean()) < 3


def test_a_cloud_mask_joins_without_mixed_codes():
    small, large = np.full((50, 60), 4, "u2"), np.full((50, 60), 9, "u2")
    small[:, 40:] = 0
    large[:, :10] = 0
    out = fetch_open.join([small, large], codes=True)
    assert (out[:, :10] == 4).all()
    assert (out[:, 10:] == 9).all()


def landsat_bands():
    """Make three bands on a 30 m grid as Landsat stores them, with a cloud and two lone red roofs."""
    dn = [(9000 + ground(520, 680, 4) * k).astype("u2") for k in (6, 7, 5)]
    for band, k in zip(dn, (6, 7, 5), strict=True):
        band[400:440, 100:160] = 60000
        band[204:230:3, 304:356:4] += 400 * k  # pale spots of one pixel, such as houses
    dn[0][60, 60] = dn[0][300, 600] = 20000
    dn[1][410:430, 110:150:2] = 65535
    return dn


def with_bad_detector(dn):
    """Spoil red values inside 32 rows, up and down, as in the Pinatubo picture of 1989. One knot is mostly bad."""
    rng = np.random.default_rng(8)
    chance = np.full((32, 60), 0.06)
    chance[10:22, 25:33] = 0.6
    ys, xs = np.nonzero(rng.random(chance.shape) < chance)
    ys, xs = np.append(ys, 31) + 200, np.append(xs, 100) + 300  # the last one sits far to the side
    red, n = dn[0].copy(), len(ys)
    red[ys, xs] = np.where(rng.random(n) < 0.8, red[ys, xs] + rng.integers(4000, 20000, n), 4000)
    return [red, dn[1], dn[2]], (ys, xs)


def test_mend_repairs_a_bad_patch_and_nothing_else():
    good = landsat_bands()
    bad, spot = with_bad_detector(good)
    fixed = fetch_open.mend(bad)
    off = np.abs(fixed[0].astype(int) - good[0].astype(int))
    assert off[spot].max() < 900, "each bad value gets the level that its green and blue call for"
    assert (off > 0).sum() <= len(spot[0]), "good values stay as they are"
    assert np.array_equal(fixed[1], good[1])
    assert np.array_equal(fixed[2], good[2])


def test_mend_leaves_roofs_and_clouds_alone():
    good = landsat_bands()
    for before, after in zip(good, fetch_open.mend(good), strict=True):
        assert np.array_equal(before, after)


def test_a_landsat_picture_shows_no_bad_red_pixels(tmp_path, monkeypatch):
    place = CONFIG["places"][0]
    left, _, _, top = fetch_open.bounds(place)
    grid30 = fetch_open.from_origin(left - 955, top + 955, 30, 30)

    def shoot(dn, folder):
        folder.mkdir()
        assets = {}
        for name, band in zip(("red", "green", "blue"), dn, strict=True):
            assets[name] = {"href": str(folder / f"{name}.tif")}
            shape = {"height": band.shape[0], "width": band.shape[1], "count": 1, "dtype": "uint16"}
            with rasterio.open(assets[name]["href"], "w", driver="GTiff", crs=CONFIG["crs"], transform=grid30, **shape) as out:
                out.write(band, 1)
        return fetch_open.picture([{"id": "a", "assets": assets, "properties": {}}], place, "landsat", None)

    good = landsat_bands()
    clean, valid = shoot(good, tmp_path / "good")
    fixed, _ = shoot(with_bad_detector(good)[0], tmp_path / "bad")
    off = np.abs(fixed.astype(int) - clean.astype(int)).max(-1)
    assert valid == 1
    assert off.max() < 40
    monkeypatch.setattr(fetch_open, "mend", lambda bands: bands)
    as_stored, _ = shoot(with_bad_detector(good)[0], tmp_path / "stored")
    patch = np.zeros(off.shape, bool)
    patch[490:620, 790:1120] = True
    assert np.array_equal(fixed[~patch], as_stored[~patch]), "the repair changes no other pixel"


def test_a_read_failure_does_not_pass_as_a_missing_scene(monkeypatch):
    def refuse(*a, **k):
        raise RasterioIOError("timed out")

    monkeypatch.setattr(
        fetch_open, "candidates", lambda place, period: [("1992-01-26", [{"id": "a", "assets": {"qa_pixel": {}}}])]
    )
    monkeypatch.setattr(fetch_open, "read", refuse)
    monkeypatch.setattr(fetch_open.time, "sleep", lambda s: None)
    row = fetch_open.build(CONFIG["places"][0], {"id": "1994", "source": "landsat"}, None)
    assert "could not read 1 of 1" in row["error"]


def sentinel_scene(folder, **levels):
    """Write a clear Sentinel-2 scene over the first place, with one file for each named band."""
    folder.mkdir(parents=True)
    left, _, _, top = fetch_open.bounds(CONFIG["places"][0])
    grid60, assets = fetch_open.from_origin(left - 600, top + 600, 60, 60), {}
    texture = np.random.default_rng(1).integers(0, 90, (400, 500))
    for name, level in levels.items():
        assets[name] = {"href": str(folder / f"{name}.tif")}
        shape = {"height": 400, "width": 500, "count": 1, "dtype": "uint16"}
        with rasterio.open(assets[name]["href"], "w", driver="GTiff", crs=CONFIG["crs"], transform=grid60, **shape) as out:
            out.write((level + texture * (name != "scl")).astype("u2"), 1)
    return {"id": folder.name, "assets": assets, "properties": {}}


CLEAR_DAY = {"red": 900, "green": 900, "blue": 700, "scl": 4}


def without(band):
    return {k: v for k, v in CLEAR_DAY.items() if k != band}


def build_scenes(monkeypatch, folder, **days):
    """Build a picture of the first place from scenes on disk."""
    found = [(day, [sentinel_scene(folder / day, **bands)]) for day, bands in days.items()]
    monkeypatch.setattr(fetch_open, "OUT", folder / "out")
    monkeypatch.setattr(fetch_open, "candidates", lambda *a: found)
    monkeypatch.setattr(fetch_open.time, "sleep", lambda s: None)
    return fetch_open.build(CONFIG["places"][0], {"id": "now", "source": "sentinel"}, None)


def test_a_day_without_one_colour_gives_way_to_the_next_clear_day(tmp_path, monkeypatch):
    row = build_scenes(monkeypatch, tmp_path, day1=without("red"), day2=CLEAR_DAY)
    assert (row["date"], row["valid_share"]) == ("day2", 1)
    row = build_scenes(monkeypatch, tmp_path / "alone", day1=without("red"))
    assert row["error"] == "day1 covers only 0% of the box"


def test_a_day_without_its_cloud_mask_is_unread_and_not_cloudy(tmp_path, monkeypatch):
    assert build_scenes(monkeypatch, tmp_path, day1=without("scl"))["error"] == "could not read 1 of 1 days"
    assert build_scenes(monkeypatch, tmp_path / "both", day1=without("scl"), day2=CLEAR_DAY)["date"] == "day2"


def build_from(monkeypatch, folder, days, enough=0.99):
    """Build a picture from made-up days. A day is its date, its clear share and the share of the box that it covers."""
    by_day = {day: (clear, cover) for day, clear, cover in days}
    monkeypatch.setattr(fetch_open, "OUT", folder)
    monkeypatch.setattr(fetch_open, "candidates", lambda *a: [(day, [{"id": day, "properties": {}}]) for day in by_day])
    monkeypatch.setattr(fetch_open, "clear_share", lambda items, *a, **k: by_day[items[0]["id"]][0])
    flat = np.zeros((4, 4, 3), "u1")
    monkeypatch.setattr(fetch_open, "picture", lambda items, *a: (flat, by_day[items[0]["id"]][1]))
    return fetch_open.build({"id": "spot"}, {"id": "now", "source": "sentinel", "enough": enough}, None)


@pytest.mark.parametrize("enough", [0.99, 0.95])
def test_the_next_clear_day_takes_over_when_the_clearest_leaves_a_part_empty(enough, tmp_path, monkeypatch):
    days = [("2026-01-01", 0.9, 1), ("2026-01-02", 1.0, 0.96), ("2026-01-03", 0.95, 0.5), ("2026-01-04", 0.8, 1)]
    row = build_from(monkeypatch, tmp_path, days, enough)
    assert (row["date"], row["clear_share"], row["valid_share"]) == ("2026-01-01", 0.9, 1)
    assert (tmp_path / "spot" / "now.png").exists()


def test_the_search_goes_on_after_a_clear_day_that_leaves_a_part_empty(tmp_path, monkeypatch):
    days = [("2026-01-01", 1.0, 0.9), *((f"2026-01-{d:02d}", 0.3, 1) for d in range(2, 7)), ("2026-01-07", 0.97, 1)]
    assert build_from(monkeypatch, tmp_path, days)["date"] == "2026-01-07"


def test_a_place_that_no_day_covers_gets_the_reason_and_no_picture(tmp_path, monkeypatch):
    row = build_from(monkeypatch, tmp_path, [("2026-01-01", 0.9, 0.5), ("2026-01-02", 1.0, 0.96)])
    assert row["error"] == "2026-01-02 covers only 96% of the box"
    assert not list(tmp_path.iterdir())


def test_the_clearest_day_wins_and_the_first_of_two_that_are_almost_equal(tmp_path, monkeypatch):
    days = [("2026-01-01", 0.8, 1), ("2026-01-02", 0.95, 1), ("2026-01-03", 0.951, 1)]
    assert build_from(monkeypatch, tmp_path, days)["date"] == "2026-01-02"


@pytest.fixture
def fetched(tmp_path, monkeypatch):
    """Fetch one place with a helper box, and return the list of downloads and the place."""
    place = {"id": "spot", "lon": 121.0, "lat": 15.0, "pin": {"now": "2026-01-01"}, "helpers": {"STRIP": [0, 9]}}
    asked = []

    def build(place, period, token):
        asked.append((place["id"], period["id"]))
        folder = tmp_path / place["id"]
        folder.mkdir(exist_ok=True)
        Image.new("RGB", (CONFIG["width"], CONFIG["height"])).save(folder / f"{period['id']}.png")
        day = (place["pin"] or {}).get(period["id"], period["from"])
        facts = {"satellite": "s", "scenes": ["a"], "native_m": 30 if period["source"] == "landsat" else 10}
        return {"place": place["id"], "period": period["id"], "date": day, **facts}

    monkeypatch.setattr(fetch_open, "OUT", tmp_path)
    monkeypatch.setattr(fetch_open, "build", build)
    monkeypatch.setattr(fetch_open, "get_json", lambda url: asked.append("token") or {"token": "t"})
    monkeypatch.setitem(CONFIG, "places", [place])
    monkeypatch.setattr("sys.argv", ["fetch_open.py"])
    assert fetch_open.main() == 0
    assert len(asked) == 7, "four periods, two for the helper box, and the token"
    asked.clear()
    return asked, place


def test_a_second_build_downloads_nothing_again(fetched, tmp_path):
    asked, _ = fetched
    notes = (tmp_path / "spot" / "scenes.json").read_text()
    assert [r["period"] for r in json.loads(notes)] == ["1990", "1994", "2001", "now"]
    assert fetch_open.main() == 0
    assert asked == []
    assert (tmp_path / "spot" / "scenes.json").read_text() == notes


@pytest.mark.parametrize("change", [{"lon": 121.1}, {"lat": 15.1}, {"shift": [5, 0]}, {"pixel_m": 20}])
def test_a_place_that_moved_is_fetched_again(change, fetched):
    asked, place = fetched
    place.update(change)
    assert fetch_open.main() == 0
    assert {("spot", p["id"]) for p in CONFIG["periods"]} <= set(asked)


def test_another_size_fetches_every_picture_again(fetched, monkeypatch):
    monkeypatch.setitem(CONFIG, "width", 1000)
    assert fetch_open.main() == 0
    assert len(fetched[0]) == 7


def test_only_the_period_with_another_pinned_day_is_fetched_again(fetched):
    asked, place = fetched
    place["pin"] = {"now": "2026-02-02"}
    assert fetch_open.main() == 0
    assert asked == ["token", ("spot", "now")]


@pytest.mark.parametrize("text", ["", "{", "[]", "null"])
def test_a_picture_with_a_damaged_note_is_fetched_again(text, fetched, tmp_path):
    (tmp_path / "spot" / "now.json").write_text(text)
    assert fetch_open.main() == 0
    assert fetched[0] == ["token", ("spot", "now")]


@pytest.mark.parametrize(
    "row",
    [None, [], {}, {"date": None}, {"date": "2026-03-03"}, {"period": "2001"}, {"place": "other"}, {"satellite": None}],
)
def test_a_picture_whose_note_has_wrong_facts_is_fetched_again(row, fetched, tmp_path):
    path = tmp_path / "spot" / "now.json"
    note = json.loads(path.read_text())
    if row:
        facts = {**note["row"], **row}
        note["row"] = {k: v for k, v in facts.items() if v is not None}
    else:
        note["row"] = row
    path.write_text(json.dumps(note))
    assert fetch_open.main() == 0
    assert fetched[0] == ["token", ("spot", "now")]


@pytest.mark.parametrize(
    "facts",
    [
        *({"date": day} for day in (None, 20010101, "soon", "2001-99-01", "20010501", "1999-12-31", "2004-01-01")),
        *({"scenes": scenes} for scenes in (None, "a", [], [7])),
        *({"native_m": size} for size in (None, "30", 10)),
        {"satellite": 7},
        {"satellite": None},
    ],
)
def test_a_note_with_impossible_facts_is_fetched_again_where_no_day_is_pinned(facts, fetched, tmp_path):
    path = tmp_path / "spot" / "2001.json"
    note = json.loads(path.read_text())
    note["row"].update(facts)
    path.write_text(json.dumps(note))
    assert fetch_open.main() == 0
    assert fetched[0] == ["token", ("spot", "2001")]


def test_a_note_without_facts_is_fetched_again(fetched, tmp_path):
    path = tmp_path / "spot" / "now.json"
    path.write_text(json.dumps({"window": json.loads(path.read_text())["window"]}))
    assert fetch_open.main() == 0
    assert fetched[0] == ["token", ("spot", "now")]


@pytest.mark.parametrize("damage", ["lost", "empty", "cut off", "another size"])
def test_a_damaged_picture_is_fetched_again(damage, fetched, tmp_path):
    path = tmp_path / "spot" / "now.png"
    whole = path.read_bytes()
    if damage == "another size":
        Image.new("RGB", (900, 700)).save(path)
    elif damage == "lost":
        path.unlink()
    else:
        path.write_bytes(b"" if damage == "empty" else whole[: len(whole) // 2])
    assert fetch_open.main() == 0
    assert fetched[0] == ["token", ("spot", "now")]


def test_new_search_dates_fetch_only_the_periods_without_a_pinned_day(fetched, monkeypatch):
    monkeypatch.setitem(CONFIG, "periods", [{**p, "to": "2027-01-01"} for p in CONFIG["periods"]])
    assert fetch_open.main() == 0
    assert "token" in fetched[0] and ("spot", "2001") in fetched[0]
    assert ("spot", "now") not in fetched[0]


def test_a_failed_download_leaves_no_note(fetched, tmp_path, monkeypatch):
    fetched[1]["pin"] = {"now": "2026-02-02"}
    monkeypatch.setattr(fetch_open, "build", lambda place, period, token: {"place": "spot", "period": "now", "error": "stop"})
    assert fetch_open.main() == 1
    assert not (tmp_path / "spot" / "now.json").exists(), "the picture on disk may be half written"


FAKE_PYTHON = """#!/bin/sh
echo "$@" >> calls.txt
for bad in $BAD; do case "$*" in *"$bad"*) exit 1 ;; esac; done
"""


def build_places(folder, *places, bad=""):
    """Run build_places.sh with a stand-in for Python that notes each call and fails where the test says."""
    (folder / "pipeline").mkdir()
    (folder / ".venv" / "bin").mkdir(parents=True)
    shutil.copy(ROOT / "pipeline" / "build_places.sh", folder / "pipeline")
    fake = folder / ".venv" / "bin" / "python"
    fake.write_text(FAKE_PYTHON)
    fake.chmod(0o755)
    command = ["bash", "pipeline/build_places.sh", *places]
    done = subprocess.run(
        command, cwd=folder, env={"PATH": "/usr/bin:/bin", "BAD": bad}, capture_output=True, text=True, check=False
    )
    calls = (folder / "calls.txt").read_text().splitlines()
    return done, [c for c in calls if "fetch_open" not in c and "old_landsat" not in c]


def test_a_failed_download_does_not_stop_the_other_places(tmp_path):
    done, calls = build_places(tmp_path, "a1", "b2", "c3", bad="b2")
    assert done.returncode == 1
    assert "b2" in done.stderr.splitlines()[-1] and "a1" not in done.stderr
    assert calls == ["pipeline/align_all.py a1 c3", "pipeline/merge.py a1 c3", "pipeline/web_sizes.py"]


@pytest.mark.parametrize("step", ["align_all", "merge", "web_sizes"])
def test_a_failed_step_does_not_stop_the_next_ones(step, tmp_path):
    done, calls = build_places(tmp_path, "a1", "b2", bad=f"b2 {step}")
    assert done.returncode == 1
    assert "b2" in done.stderr.splitlines()[-1]
    assert calls == ["pipeline/align_all.py a1", "pipeline/merge.py a1", "pipeline/web_sizes.py"]


def test_a_good_build_ends_well(tmp_path):
    done, calls = build_places(tmp_path, "a1")
    assert (done.returncode, done.stderr, calls[-1]) == (0, "", "pipeline/web_sizes.py")


@pytest.mark.parametrize("step", ["fetch_open", "old_landsat"])
def test_a_build_without_any_download_stops(step, tmp_path):
    done, calls = build_places(tmp_path, "a1", "b2", bad=step)
    assert done.returncode == 1
    assert "a1 b2" in done.stderr
    assert calls == [], "without a name, the next steps would take every place"


def test_a_recent_picture_of_another_spot_is_not_reused(tmp_path, monkeypatch):
    monkeypatch.setattr(game_today, "RAW", tmp_path)
    monkeypatch.setattr(game_today, "SITE", tmp_path / "site")
    for d in (tmp_path / "today", tmp_path / "site" / "today"):
        d.mkdir(parents=True)
    (tmp_path / "site" / "today" / "g001.webp").write_bytes(b"old")
    note = {"date": "2025-01-01", "satellite": "s", "lon": 121.0, "lat": 14.0}
    (tmp_path / "today" / "g001.json").write_text(json.dumps(note))
    asked = []
    monkeypatch.setattr(game_today.fo, "build", lambda place, *a: asked.append(place) or {"error": "stop"})
    same = {"id": "g001", "lon": 121.0, "lat": 14.0}
    assert game_today.today(same) == {"date": "2025-01-01", "satellite": "s"}
    assert game_today.today({**same, "lat": 9.0}) is None
    assert [p["lat"] for p in asked] == [9.0]


SCENE = {"id": "g001", "date": "1984-02-21", "lon": 121.0, "lat": 14.0, "source_photo": "F2", "offset_m": 10, "blocks": 9}
PHOTO = fetch_open.webp(Image.new("L", (40, 30), 90), 74)
REAL_TODAY = game_today.today
TOWN = {"id": "town", "game": "g001", "photo": "F2", "date": "1984-02-21", "lon": 121.0, "lat": 14.0}


@pytest.mark.parametrize("bad", [{"offset_m": 200, "blocks": 9}, {"offset_m": 10, "blocks": 2}, {"offset_m": None, "blocks": 0}])
def test_the_site_refuses_a_game_photo_that_failed_its_check(bad, tmp_path, monkeypatch):
    monkeypatch.setattr(game_today, "RAW", tmp_path)
    monkeypatch.setattr(game_today, "SITE", tmp_path / "site")
    (tmp_path / "scenes.json").write_text(json.dumps([{**SCENE, **bad}]))
    monkeypatch.setattr(game_today, "today", lambda scene: None)
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match="failed their position check: g001"):
        game_today.main()
    assert not (tmp_path / "site" / "scenes.json").exists()


@pytest.fixture
def one_game_photo(tmp_path, monkeypatch):
    """Make a game with one photo, and a map that names another photo for it."""
    monkeypatch.setattr(game_today, "RAW", tmp_path)
    monkeypatch.setattr(game_today, "SITE", tmp_path / "site")
    monkeypatch.setattr(game_today, "MAP", tmp_path / "index.json")
    monkeypatch.setattr(game_today, "MADE", {})
    monkeypatch.setattr(game_today, "today", lambda scene: {"date": "2026-01-01", "satellite": "s"})
    for side in ("width", "height"):
        monkeypatch.setitem(CONFIG, side, CONFIG[side])  # main() sets the size of a game photo for all modules
    (tmp_path / "scenes").mkdir()
    (tmp_path / "scenes" / "g001.webp").write_bytes(PHOTO)
    (tmp_path / "scenes.json").write_text(json.dumps([SCENE]))
    (tmp_path / "index.json").write_text(json.dumps([{**TOWN, "photo": "F1"}]))
    return tmp_path


def test_a_wrong_map_entry_stops_the_game_before_it_writes(one_game_photo, monkeypatch):
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match=r"town.*--new-picks"):
        game_today.main()
    assert not (one_game_photo / "site").exists()


def test_a_photo_that_left_the_game_stops_the_run_while_the_map_shows_it(one_game_photo, monkeypatch):
    entries = [{**TOWN, "id": "gone", "game": "g002"}]
    (one_game_photo / "index.json").write_text(json.dumps(entries))
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match="gone"):
        game_today.main()
    assert not (one_game_photo / "site").exists()


@pytest.mark.parametrize("text", ["", "[{", "null", "{}"])
def test_a_damaged_map_list_stops_the_game_with_its_name(text, one_game_photo, monkeypatch):
    (one_game_photo / "index.json").write_text(text)
    for args in ([], ["--new-picks"]):
        monkeypatch.setattr("sys.argv", ["game_today.py", *args])
        with pytest.raises(SystemExit, match=r"index\.json is empty or damaged"):
            game_today.main()
    assert not (one_game_photo / "site").exists()


def test_the_map_loses_a_replaced_photo_and_keeps_the_other_places(one_game_photo, monkeypatch):
    path = one_game_photo / "index.json"
    kept = {"id": "far", "photo": "F7", "date": "1984-02-20", "lon": 122.0, "lat": 15.0}
    path.write_text(json.dumps([*json.loads(path.read_text()), kept]))
    monkeypatch.setattr("sys.argv", ["game_today.py", "--new-picks"])
    game_today.main()
    assert json.loads(path.read_text()) == [kept], "the map must not show a new picture beside old facts"


def test_the_map_gets_the_date_of_a_new_recent_picture_of_the_game(one_game_photo, monkeypatch):
    path = one_game_photo / "index.json"
    path.write_text(json.dumps([{**TOWN, "today": {"date": "2025-01-01"}}]))
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    game_today.main()
    assert json.loads(path.read_text())[0]["today"]["date"] == "2026-01-01"


def test_a_corrected_day_of_an_old_photo_stops_the_run_while_the_map_shows_the_wrong_day(one_game_photo, monkeypatch):
    (one_game_photo / "index.json").write_text(json.dumps([{**TOWN, "date": "1984-02-20"}]))
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match=r"another photo or day for town"):
        game_today.main()
    assert not (one_game_photo / "site").exists()


@pytest.mark.parametrize("left", [(), ("note",), ("picture",)])
def test_a_run_for_one_photo_stops_when_the_recent_picture_of_another_is_gone(left, one_game_photo, monkeypatch):
    other = {**SCENE, "id": "g002", "lat": 15.0}
    (one_game_photo / "scenes.json").write_text(json.dumps([SCENE, other]))
    (one_game_photo / "scenes" / "g002.webp").write_bytes(PHOTO)
    (one_game_photo / "index.json").write_text(json.dumps([TOWN]))
    (one_game_photo / "today").mkdir()
    note = {"date": "2025-01-01", "satellite": "s", "lon": 121.0, "lat": 15.0}
    if "note" in left:
        (one_game_photo / "today" / "g002.json").write_text(json.dumps(note))
    if "picture" in left:
        (one_game_photo / "site" / "today").mkdir(parents=True)
        (one_game_photo / "site" / "today" / "g002.webp").write_bytes(PHOTO)
    monkeypatch.setattr("sys.argv", ["game_today.py", "g001"])
    with pytest.raises(SystemExit, match="recent picture of g002 is missing"):
        game_today.main()
    assert not (one_game_photo / "site" / "scenes.json").exists()
    monkeypatch.setattr("sys.argv", ["game_today.py", "g001", "g002"])
    game_today.main()
    shown = json.loads((one_game_photo / "site" / "scenes.json").read_text())
    assert [s["today"]["date"] for s in shown] == ["2026-01-01"] * 2


@pytest.mark.parametrize("note", [None, {"date": "2025-01-01", "satellite": "s", "lon": 120.0, "lat": 14.0}])
def test_the_map_never_keeps_a_recent_picture_of_another_spot(note, one_game_photo, monkeypatch):
    """The note does not fit the spot, and the search finds no clear day for a new picture."""
    monkeypatch.setattr(game_today, "today", REAL_TODAY)
    monkeypatch.setattr(game_today.fo, "build", lambda *a: {"error": "no scene in 0 days"})
    path = one_game_photo / "index.json"
    path.write_text(json.dumps([{**TOWN, "today": {"date": "2025-01-01"}}]))
    for folder in ("today", "site/today"):
        (one_game_photo / folder).mkdir(parents=True)
    (one_game_photo / "site" / "today" / "g001.webp").write_bytes(PHOTO)
    if note:
        (one_game_photo / "today" / "g001.json").write_text(json.dumps(note))
    before = path.read_text()
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match="no clear recent picture for g001"):
        game_today.main()
    assert path.read_text() == before and not (one_game_photo / "site" / "scenes.json").exists()


def test_the_map_never_points_to_a_recent_picture_that_does_not_exist(one_game_photo, monkeypatch):
    """The picture is gone, and the search finds no clear day for a new one."""
    path = one_game_photo / "index.json"
    path.write_text(json.dumps([{**TOWN, "today": {"date": "2025-01-01"}}]))
    before = path.read_text()
    monkeypatch.setattr(game_today, "today", lambda scene: None)
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match="no clear recent picture for g001"):
        game_today.main()
    assert path.read_text() == before and not (one_game_photo / "site" / "scenes.json").exists()


def test_a_lost_game_photo_stops_the_game_before_it_writes(one_game_photo, monkeypatch):
    (one_game_photo / "scenes" / "g001.webp").unlink()
    monkeypatch.setattr("sys.argv", ["game_today.py", "--new-picks"])
    with pytest.raises(SystemExit, match="g001"):
        game_today.main()
    assert not (one_game_photo / "site").exists()


def test_new_picks_reach_the_site_and_the_last_line_names_the_next_steps(one_game_photo, monkeypatch, capsys):
    monkeypatch.setattr("sys.argv", ["game_today.py", "--new-picks"])
    game_today.main()
    assert (one_game_photo / "site" / "scenes" / "g001.webp").read_bytes() == PHOTO
    assert json.loads((one_game_photo / "site" / "scenes.json").read_text())[0]["photo"] == "F2"
    last = capsys.readouterr().out.splitlines()[-1]
    assert last.index("pipeline/atlas/publish.py") < last.index("pipeline/web_sizes.py")


@pytest.mark.parametrize("data", [b"", b"new", PHOTO[:-20]], ids=["empty", "no picture", "cut off"])
def test_a_damaged_game_photo_stops_the_game_before_it_writes(data, one_game_photo, monkeypatch):
    (one_game_photo / "scenes" / "g001.webp").write_bytes(data)
    monkeypatch.setattr("sys.argv", ["game_today.py", "--new-picks"])
    with pytest.raises(SystemExit, match="g001"):
        game_today.main()
    assert not (one_game_photo / "site").exists()


@pytest.mark.parametrize(
    "rows",
    [
        [{**SCENE, "id": "../../far"}],
        [{**SCENE, "id": ["g001"]}],
        [SCENE, SCENE],
        [{k: v for k, v in SCENE.items() if k != "id"}],
        [{**SCENE, "lon": "121"}],
        [{**SCENE, "source_photo": None}],
        ["g001"],
    ],
)
def test_a_damaged_list_of_scenes_stops_the_game_with_its_name(rows, one_game_photo, monkeypatch):
    (one_game_photo / "scenes.json").write_text(json.dumps(rows))
    monkeypatch.setattr("sys.argv", ["game_today.py", "--new-picks"])
    with pytest.raises(SystemExit, match=r"scenes\.json is damaged"):
        game_today.main()
    assert not (one_game_photo / "site").exists()


def test_a_game_run_that_stops_halfway_keeps_the_old_pictures_and_dates(tmp_path, monkeypatch):
    monkeypatch.setattr(game_today, "RAW", tmp_path / "raw")
    monkeypatch.setattr(game_today, "SITE", tmp_path / "site")
    monkeypatch.setattr(game_today, "MAP", tmp_path / "index.json")
    monkeypatch.setattr(game_today, "MADE", {})
    monkeypatch.setattr(game_today.fo, "OUT", tmp_path / "open")
    for side in ("width", "height"):
        monkeypatch.setitem(CONFIG, side, CONFIG[side])
    scenes = [{**SCENE, "id": i} for i in ("g001", "g002")]
    for folder in ("raw/scenes", "raw/today", "site/scenes", "site/today", "open/game-g001"):
        (tmp_path / folder).mkdir(parents=True)
    (tmp_path / "raw" / "scenes.json").write_text(json.dumps(scenes))
    for scene in scenes:
        (tmp_path / "raw" / "scenes" / f"{scene['id']}.webp").write_bytes(PHOTO)
        for kind in ("scenes", "today"):
            (tmp_path / "site" / kind / f"{scene['id']}.webp").write_bytes(b"old")
        old = {"date": "2025-01-01", "satellite": "s", "lon": 120.0, "lat": 14.0}
        (tmp_path / "raw" / "today" / f"{scene['id']}.json").write_text(json.dumps(old))
    Image.new("RGB", (40, 30), (90, 120, 90)).save(tmp_path / "open" / "game-g001" / "now.png")

    def build(place, period, token):
        if place["id"] == "game-g002":
            raise TimeoutError("offline")
        return {"date": "2026-01-01", "satellite": "s", "clear_share": 1.0}

    monkeypatch.setattr(game_today.fo, "build", build)
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    before = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    with pytest.raises(TimeoutError):
        game_today.main()
    assert {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()} == before


def test_only_a_dark_recent_picture_gets_lighter():
    grey = np.random.default_rng(2).integers(0, 90, (60, 80, 3), "u1")
    dark, normal = Image.fromarray(grey // 2), Image.fromarray(grey + 60)
    assert np.percentile(np.asarray(game_today.lift(dark).convert("L")), 85) > 60
    assert game_today.lift(dark).getpixel((0, 0)) >= dark.getpixel((0, 0))
    assert game_today.lift(normal) is normal


def coast(land=60.0):
    """Make a picture with land on the left and smooth, darker sea on the right."""
    grey = ground(1380, 1840, seed=8)
    grey = (grey - np.median(grey)) * 0.2 + land
    grey[:, 1000:] = 25
    return np.repeat(np.clip(grey, 0, 255).astype("u1")[..., None], 3, -1)


def test_dark_land_in_the_newest_picture_gets_lighter_and_the_sea_does_not_count():
    dark, light = coast(60), coast(120)
    out = np.asarray(merge.lift_land(Image.fromarray(dark), light))
    assert np.median(out[:, :900]) == pytest.approx(merge.LIGHT_LAND, abs=2)
    order = np.argsort(dark[:, :900, 0], axis=None)
    assert (np.diff(out[:, :900, 0].ravel()[order].astype(int)) >= 0).all(), "a darker spot must stay darker"
    kept = Image.fromarray(light)
    assert merge.lift_land(kept, light) is kept


def test_a_picture_with_a_magenta_cast_gets_neutral_towns_and_keeps_its_green():
    a = np.full((400, 400, 3), (50, 86, 49), "u1")
    a[:, :100] = (94, 68, 86)
    out = np.asarray(merge.less_magenta(Image.fromarray(a)))
    town = out[200, 50].astype(int)
    assert town[1] >= min(town[0], town[2]) - 1
    assert abs(town @ (0.3, 0.59, 0.11) - 77.8) < 4, "the town keeps its brightness"
    assert (out[:, 100:] == a[:, 100:]).all()


def test_a_few_magenta_roofs_stay_as_they_are():
    a = np.full((400, 400, 3), (50, 86, 49), "u1")
    a[:20, :100] = (94, 68, 86)
    picture = Image.fromarray(a)
    assert merge.less_magenta(picture) is picture


@pytest.mark.parametrize("pid", PLACES)
def test_no_published_picture_is_dark_or_magenta(pid):
    ref = np.asarray(Image.open(SCENES / pid / "2001.webp").convert("RGB"))
    for period in ("1990", "1994", "2001", "now"):
        a = np.asarray(Image.open(SCENES / pid / f"{period}.webp").convert("RGB"))
        assert merge.magenta(a).mean() < merge.CAST, period
    land = np.asarray(Image.open(SCENES / pid / "now.webp").convert("L"))[merge.land_mask(ref)]
    assert np.median(land) >= merge.LIGHT_LAND - 4


def test_a_place_without_an_accuracy_check_does_not_publish(tmp_path, monkeypatch):
    monkeypatch.setattr(merge, "SITE", tmp_path)
    monkeypatch.setattr(merge, "leftover", lambda pic, place: None)
    monkeypatch.setattr("sys.argv", ["merge.py", "taal"])
    size = (CONFIG["height"], CONFIG["width"])
    strip = [{"frame": "D3C1215-300958F034"}]
    monkeypatch.setattr(merge, "merge", lambda place: (np.random.default_rng(1).random(size) * 200, np.ones(size, bool), strip))
    with pytest.raises(SystemExit, match="taal"):
        merge.main()
    assert not list(tmp_path.rglob("*.webp"))


GOOD = {"patches": 40, "median_m": 50, "p80_m": 60, "wide_median_m": 60, "near_share": 0.5}


def merge_two(folder, monkeypatch, check, cover, lost=None):
    """Run merge.py on two made-up places. The first one has the given faults, and the second one is good."""
    size = (CONFIG["height"], CONFIG["width"])
    monkeypatch.setattr(merge, "ROOT", folder)
    monkeypatch.setattr(merge, "SITE", folder / "site")
    monkeypatch.setitem(CONFIG, "places", [{"id": p, "name": p, "lon": 121.0, "lat": 15.0} for p in ("bad", "good")])
    for place in ("bad", "good"):
        (folder / "data" / "open" / place).mkdir(parents=True)
        (folder / "data" / "open" / place / "scenes.json").write_text("[]")
    row = {"place": "bad", "period": "1990", "date": "1990-01-01", "satellite": "s", "native_m": 30, "scenes": ["a"]}
    rows = {"1990.png": [row], "date": [{**row, "date": None}], "period": [{**row, "period": "../../far"}], "row": ["1990"]}
    if lost in rows:
        (folder / "data" / "open" / "bad" / "scenes.json").write_text(json.dumps(rows[lost]))
    if lost in ("date", "period", "row"):
        for name in ("1990", "../../far"):
            Image.new("RGB", (40, 30), (90, 120, 90)).save(folder / "data" / "open" / "bad" / f"{name}.png")
    if lost == "scenes.json":
        (folder / "data" / "open" / "bad" / "scenes.json").write_text("[{")

    def strips(place):
        if lost == "STRIP.json" and place == "bad":
            raise FileNotFoundError(2, "No such file", "data/aligned/bad/STRIP.json")
        seen = np.ones(size, bool)
        seen[: round(size[0] * (1 - cover)) if place == "bad" else 0] = False
        frame = "UNKNOWN" if lost == "frame" and place == "bad" else "D3C1215-300958F034"
        return np.random.default_rng(1).random(size) * 200, seen, [{"frame": frame}]

    monkeypatch.setattr(merge, "merge", strips)
    real = merge.leftover

    def leftover(pic, place):
        if place["id"] == "bad" and lost == "2001.png":
            return real(pic, place)
        return {**GOOD, **check} if place["id"] == "bad" else GOOD

    monkeypatch.setattr(merge, "leftover", leftover)
    monkeypatch.setattr("sys.argv", ["merge.py"])
    (folder / "site").mkdir(exist_ok=True)
    merge.main()


@pytest.mark.parametrize(
    ("check", "cover", "lost", "why"),
    [
        ({"median_m": 51}, 1, None, "bad: the typical gap is 51 m"),
        ({"wide_median_m": 61}, 1, None, "bad: .*differ by 11 m"),
        ({"wide_median_m": 39}, 1, None, "bad: .*differ by 11 m"),
        ({}, 0.98, None, "bad: the old photo covers only 97.97%"),
        ({}, 0, None, "bad: the old photo covers only 0.00%"),
        ({}, 1, "STRIP.json", "bad: .*STRIP.json"),
        ({}, 1, "2001.png", "bad: .*2001.png"),
        ({}, 1, "1990.png", "bad: .*1990.png"),
        ({}, 1, "scenes.json", "bad: .*scenes.json is empty or damaged"),
        ({}, 1, "date", "bad: .*scenes.json is damaged"),
        ({}, 1, "period", "bad: .*scenes.json is damaged"),
        ({}, 1, "row", "bad: .*scenes.json is damaged"),
        ({}, 1, "frame", "bad: KeyError: 'UNKNOWN'"),
    ],
)
def test_a_badly_placed_photo_does_not_reach_the_site(check, cover, lost, why, tmp_path, monkeypatch):
    with pytest.raises(SystemExit, match=why):
        merge_two(tmp_path, monkeypatch, check, cover, lost)
    assert not (tmp_path / "site" / "bad").exists()
    assert (tmp_path / "site" / "good" / "place.json").exists(), "a bad place does not hold up the others"


def test_a_photo_at_the_limits_reaches_the_site(tmp_path, monkeypatch):
    merge_two(tmp_path, monkeypatch, {}, 0.9905)
    assert (tmp_path / "site" / "bad" / "then.webp").exists()
    assert not list(tmp_path.rglob("*.part"))


def test_new_files_reach_the_site_together_or_not_at_all(tmp_path):
    picture, facts = tmp_path / "now.webp", tmp_path / "place.json"
    picture.write_bytes(b"old picture")
    facts.write_bytes(b"old date")
    blocked = tmp_path / "place.json.part"
    blocked.mkdir()  # the last write fails, as it does on a full disk
    new = {picture: b"new picture", facts: b"new date"}
    with pytest.raises(OSError):
        fetch_open.swap_in(new)
    assert (picture.read_bytes(), facts.read_bytes()) == (b"old picture", b"old date")
    blocked.rmdir()
    fetch_open.swap_in(new)
    assert (picture.read_bytes(), facts.read_bytes()) == (b"new picture", b"new date")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["now.webp", "place.json"]


def refuse_to_replace(monkeypatch, name, error=OSError):
    """Make the swap of one file fail after the files before it went in."""
    real = Path.replace

    def replace(self, target):
        if self.name == f"{name}.part":
            raise error("disk trouble")
        return real(self, target)

    monkeypatch.setattr(Path, "replace", replace)


@pytest.mark.parametrize("error", [OSError, KeyboardInterrupt])
def test_a_swap_that_fails_halfway_puts_the_old_files_back(error, tmp_path, monkeypatch):
    picture, extra, facts = (tmp_path / n for n in ("now.webp", "extra.webp", "place.json"))
    picture.write_bytes(b"old picture")
    facts.write_bytes(b"old date")
    refuse_to_replace(monkeypatch, "place.json", error)
    with pytest.raises(error):
        fetch_open.swap_in({picture: b"new picture", extra: b"new file", facts: b"new date"})
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == {"now.webp": b"old picture", "place.json": b"old date"}


def test_a_story_whose_list_cannot_change_keeps_its_old_pictures(tmp_path, monkeypatch):
    for name in ("bad/then.webp", "bad/place.json", "index.json"):
        (tmp_path / "site" / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / "site" / name).write_text(json.dumps({"id": "bad", "is": "old"}))
    refuse_to_replace(monkeypatch, "index.json")
    before = {p: p.read_bytes() for p in (tmp_path / "site").rglob("*") if p.is_file()}
    with pytest.raises(SystemExit, match=r"(?s)bad: .*disk trouble.*good: .*disk trouble"):
        merge_two(tmp_path, monkeypatch, {}, 1)
    assert {p: p.read_bytes() for p in (tmp_path / "site").rglob("*") if p.is_file()} == before


def test_a_story_place_changes_in_one_step(tmp_path, monkeypatch):
    steps = []
    real = merge.swap_in
    monkeypatch.setattr(merge, "swap_in", lambda files: steps.append({p.name for p in files}) or real(files))
    merge_two(tmp_path, monkeypatch, {}, 1)
    assert steps == [{"then.webp", "thumb.webp", "place.json", "index.json"}] * 2
    assert json.loads((tmp_path / "site" / "index.json").read_text()) == [], "both places wait for a story"


MSS = "LM01_L1TP_122053_19730126_02_T2"
OLD_COAST = np.round(coast(45) * (0.9, 1.6, 0.5)).astype("u1")


@pytest.fixture
def old_landsat_place(tmp_path, monkeypatch):
    """Make a place whose old picture is from Landsat, with dark land in each later picture."""
    monkeypatch.setattr(merge, "ROOT", tmp_path)
    monkeypatch.setattr(merge, "SITE", tmp_path / "site")
    folder = tmp_path / "data" / "open" / "spot"
    folder.mkdir(parents=True)
    Image.fromarray(OLD_COAST).save(folder / "then.png")
    place = {"id": "spot", "name": "Spot", "lon": 123.9, "lat": 10.3, "pixel_m": 20, "mss": MSS}
    facts = {"date": "1973-01-26", "satellite": "landsat-1", "scenes": [MSS], "native_m": 60, "valid_share": 1.0}
    facts["ground"] = {"centre": [123.9, 10.3], "shift": [0, 0], "size": [1840, 1380], "pixel_m": 20}
    (folder / "then.json").write_text(json.dumps(facts))
    days = {"1990": ("1989-05-12", 30), "1994": ("1995-05-05", 30), CHECK: ("2001-09-18", 30), "now": ("2025-01-18", 10)}
    rows = []
    for period, (day, size) in days.items():
        Image.fromarray(coast(45)).save(folder / f"{period}.png")
        rows.append({"place": "spot", "period": period, "date": day, "satellite": "s", "scenes": ["a"], "native_m": size})
    (folder / "scenes.json").write_text(json.dumps(rows))
    write_notes(folder, place)
    return folder, facts, place


def test_a_place_with_an_old_landsat_picture_needs_no_strips(old_landsat_place, tmp_path):
    files, _ = merge.finish(old_landsat_place[2])
    info = json.loads(files[tmp_path / "site" / "spot" / "place.json"])
    assert info["pixel_m"] == 20
    assert info["check_2001"]["patches"] >= 25
    assert info["check_2001"]["median_m"] == 0, "the made-up pictures show the same ground"
    facts = {"date": "1973-01-26", "satellite": "landsat-1", "source": "landsat", "photos": [MSS], "native_m": 60}
    assert info["stops"][0] == {"id": "then", "file": "then.webp", **facts}
    assert [s["source"] for s in info["stops"]] == ["landsat"] * 4 + ["sentinel"]
    picture = {
        p.stem: np.asarray(Image.open(io.BytesIO(files[p])).convert("RGB")).astype(int) for p in files if p.suffix == ".webp"
    }
    off = np.abs(picture["then"][:, :900] - OLD_COAST[:, :900].astype(int))
    assert off.mean(axis=(0, 1)).max() < 4, "each band of the old picture keeps its level"
    for period in ("1990", "1994", CHECK, "now"):
        assert np.median(picture[period][:, :900]) > merge.LIGHT_LAND - 6, f"{period} has lighter land"


def write_notes(folder, place):
    """Save the note that fetch_open.py puts beside each later picture."""
    for facts in json.loads((folder / "scenes.json").read_text()):
        period = next(p for p in CONFIG["periods"] if p["id"] == facts["period"])
        note = {"window": fetch_open.window(place, period), "row": facts}
        (folder / f"{facts['period']}.json").write_text(json.dumps(note))


@pytest.mark.parametrize("period", ["1990", "now"])
def test_a_later_picture_without_its_note_stops_the_merge(period, old_landsat_place):
    """fetch_open.py removes the note first and writes it last, so a run that stopped halfway leaves a new picture without one."""
    folder, _, place = old_landsat_place
    (folder / f"{period}.json").unlink()
    with pytest.raises(SystemExit, match=rf"{period}\.png has no note.*Run fetch_open\.py spot again"):
        merge.finish(place)


@pytest.mark.parametrize("change", [{}, {"lon": 123.91}, {"pixel_m": 10}, {"shift": [3, 0]}, {"pin": {"1994": "1994-01-01"}}])
def test_a_later_picture_of_other_ground_or_another_day_stops_the_merge(change, old_landsat_place):
    folder, facts, place = old_landsat_place
    write_notes(folder, place)
    moved = {**place, **change}
    # The old picture is new, so only the later ones show the ground from before the move.
    (folder / "then.json").write_text(json.dumps({**facts, "ground": fetch_open.ground(moved)}))
    if not change:
        assert merge.finish(moved)
        return
    with pytest.raises(SystemExit, match=r"19\d\d\.png does not fit places\.json.*fetch_open\.py spot"):
        merge.finish(moved)


@pytest.mark.parametrize("period", ["1990", "1994", "now"])
def test_a_later_picture_of_another_size_or_with_other_facts_stops_the_merge(period, old_landsat_place):
    folder, _, place = old_landsat_place
    whole = (folder / f"{period}.png").read_bytes()
    Image.fromarray(coast(45)[:690, :920]).save(folder / f"{period}.png")
    with pytest.raises(SystemExit, match=rf"{period}\.png does not fit"):
        merge.finish(place)
    (folder / f"{period}.png").write_bytes(whole)
    write_notes(folder, place)
    note = json.loads((folder / f"{period}.json").read_text())
    note["row"]["scenes"] = ["b"]
    (folder / f"{period}.json").write_text(json.dumps(note))
    with pytest.raises(SystemExit, match=rf"{period}\.png does not fit"):
        merge.finish(place)


def test_the_older_pictures_of_a_place_with_a_spy_photo_stay_as_they_are(old_landsat_place):
    pictures = {row["period"]: picture for row, picture in merge.later_pictures(old_landsat_place[2], lift=False)}
    for period in ("1990", "1994", CHECK):
        assert np.array_equal(np.asarray(pictures[period]), coast(45)), period
    assert np.median(np.asarray(pictures["now"])[:, :900]) > merge.LIGHT_LAND - 6


@pytest.mark.parametrize(
    ("change", "why"),
    [
        (None, r"then\.json is missing"),
        ("[{", r"then\.json is empty or damaged"),
        *(({"date": day}, r"does not describe LM01.*old_landsat\.py spot") for day in (None, "", "soon", "1984-02-20", 1973)),
        *(({"satellite": name}, r"does not describe LM01") for name in (None, "", "KH-9 HEXAGON")),
        *(({"scenes": s}, r"does not describe LM01") for s in (None, MSS, [], ["LM02_L1TP_122053_19730126_02_T2"])),
        ({"native_m": 10}, r"does not describe LM01"),
        *(({"valid_share": v}, r"then\.json is damaged") for v in (None, "1", True, float("nan"), float("inf"), -1, 1.01)),
        ({"valid_share": 0.98}, r"covers only 98\.00%"),
        ({"ground": None}, r"does not show the ground.*old_landsat\.py spot"),
    ],
)
def test_a_wrong_old_landsat_picture_stops_with_the_reason(change, why, old_landsat_place):
    folder, facts, place = old_landsat_place
    if change is None:
        (folder / "then.json").unlink()
    else:
        (folder / "then.json").write_text(change if isinstance(change, str) else json.dumps({**facts, **change}))
    with pytest.raises(SystemExit, match=why):
        merge.finish(place)


@pytest.mark.parametrize("change", [{"lon": 123.91}, {"lat": 10.31}, {"shift": [3, 0]}, {"pixel_m": 10}])
def test_an_old_landsat_picture_of_other_ground_stops_the_merge(change, old_landsat_place):
    with pytest.raises(SystemExit, match=r"does not show the ground.*old_landsat\.py spot"):
        merge.finish({**old_landsat_place[2], **change})


def test_an_old_landsat_picture_of_another_size_stops_the_merge(old_landsat_place):
    folder, _, place = old_landsat_place
    Image.fromarray(OLD_COAST[:690, :920]).save(folder / "then.png")
    with pytest.raises(SystemExit, match="does not show the ground"):
        merge.finish(place)


def test_index_row_keeps_public_facts_only():
    names = [f"{c} Corner {a} dec" for c in ("NW", "NE", "SE", "SW") for a in ("Long", "Lat")]
    meta = [{"fieldName": n, "value": "12.3456"} for n in names] + [{"fieldName": "Acquisition Date", "value": "1984/02/21"}]
    r = row(
        {"entityId": "A1", "metadata": meta, "browse": [{"browsePath": "https://x/y.jpg"}], "options": {"download": False}},
        "hexagon",
    )
    assert r["date"] == "1984-02-21"
    assert r["ring"][0] == [12.346, 12.346]
    assert r["cloud_pct"] is None


@pytest.mark.parametrize("pid", PLACES)
def test_each_recent_picture_comes_from_one_satellite_on_the_pinned_day(pid):
    now = json.loads((SCENES / pid / "place.json").read_text())["stops"][-1]
    assert len({name[:3] for name in now["photos"]}) == 1
    pin = next(p for p in CONFIG["places"] if p["id"] == pid).get("pin", {})
    assert now["date"] == pin.get("now", now["date"])


def published(pid, name):
    with Image.open(SCENES / pid / name) as im:
        return np.asarray(im.convert("L")).astype("f4")


def test_the_published_subic_pictures_show_no_box_and_no_white_hills():
    then, now = published("subic", "then.webp"), published("subic", "now.webp")
    assert np.mean(then[:420, 850:1500] > 230) < 0.04
    assert abs(np.median(then[113:137, 340:460]) - np.median(then[218:242, 340:460])) < 45
    assert abs(np.median(now[900:940, 700:740]) - np.median(now[900:940, 900:940])) < 12


def test_the_published_pinatubo_picture_of_1989_has_no_bad_red_pixels():
    with Image.open(SCENES / "pinatubo" / "1990.webp") as im:
        rgb = np.asarray(im.convert("RGB")).astype(int)[430:560, 1380:1780]
    assert (rgb[..., 0] - rgb[..., 1:].max(-1) > 60).sum() < 40


def test_the_published_bulacan_haze_has_no_dark_holes():
    then = published("bulacan", "then.webp")
    for x, y in ((1725, 455), (1750, 517), (1340, 655)):
        around = np.median(then[y - 40 : y + 40, x - 40 : x + 40])
        assert then[y - 8 : y + 8, x - 8 : x + 8].mean() > around - 40


@pytest.mark.parametrize("pid", PLACES)
def test_each_place_is_complete_and_lined_up(pid):
    info = json.loads((SCENES / pid / "place.json").read_text())
    assert info["spy_cover"] >= merge.MIN_COVER
    assert info["check_2001"]["patches"] >= 25
    assert info["check_2001"]["median_m"] <= merge.MAX_MEDIAN_M
    assert abs(info["check_2001"]["wide_median_m"] - info["check_2001"]["median_m"]) <= merge.MAX_DIFFER_M
    assert 0 < info["check_2001"]["near_share"] <= 1
    dates = [s["date"] for s in info["stops"]]
    assert dates == sorted(dates)
    assert dates[0] < "1985"
    assert dates[-1] >= "2025"
    for s in info["stops"]:
        with Image.open(SCENES / pid / s["file"]) as im:
            assert im.size == (info["width"], info["height"])


@pytest.mark.parametrize("place", CONFIG["places"], ids=lambda p: p["id"])
def test_the_site_shows_the_ground_and_the_old_picture_that_places_json_names(place):
    info = json.loads((SCENES / place["id"] / "place.json").read_text())
    assert info["pixel_m"] == fetch_open.pixel_m(place)
    assert info["corners"] == merge.place_box(place)
    then = info["stops"][0]
    if "mss" in place:
        assert (then["source"], then["photos"]) == ("landsat", [place["mss"]])
    else:
        assert then["source"] == "spy"


def test_a_place_without_a_story_waits_outside_the_index(tmp_path, monkeypatch):
    monkeypatch.setattr(merge, "SITE", tmp_path)
    monkeypatch.setitem(CONFIG, "places", [{"id": "b"}, {"id": "a"}, {"id": "c"}, {"id": "not built"}])
    for info in ({"id": "a"}, {"id": "b"}, {"id": "c", "story": False}):
        (tmp_path / info["id"]).mkdir()
        (tmp_path / info["id"] / "place.json").write_text(json.dumps(info))
    merge.write_index()
    assert [p["id"] for p in json.loads((tmp_path / "index.json").read_text())] == ["b", "a"]


def test_a_rebuild_keeps_the_story_mark_as_it_is(tmp_path):
    assert merge.waits_for_story(tmp_path), "a new place waits"
    (tmp_path / "place.json").write_text(json.dumps({"id": "a", "story": False}))
    assert merge.waits_for_story(tmp_path), "only the person who publishes the story removes the mark"
    (tmp_path / "place.json").write_text(json.dumps({"id": "a"}))
    assert not merge.waits_for_story(tmp_path)


def with_story():
    return [p for p in PLACES if json.loads((SCENES / p / "place.json").read_text()).get("story", True)]


def test_the_index_lists_the_finished_places_in_order():
    assert [p["id"] for p in json.loads((SCENES / "index.json").read_text())] == with_story()


@pytest.mark.parametrize("pid", PLACES)
def test_each_picture_has_the_pinned_date(pid):
    pin = next(p for p in CONFIG["places"] if p["id"] == pid).get("pin", {})
    stops = json.loads((SCENES / pid / "place.json").read_text())["stops"][1:]
    assert all(s["date"] == pin.get(s["id"], s["date"]) for s in stops)
    if PLACES.index(pid) >= 5:
        assert set(pin) == {s["id"] for s in stops}, "the stories describe these days"


def test_stories_match_the_places_and_their_marks_fit():
    stories = json.loads((SCENES / "stories.json").read_text())
    assert [s["id"] for s in stories] == with_story()
    for s in stories:
        assert s["sources"], f"{s['id']} needs a source"
        assert s["marks"], f"{s['id']} needs a mark"
        for m in s["marks"]:
            assert 0 < m["x"] < CONFIG["width"]
            assert 0 < m["y"] < CONFIG["height"]
        assert not re.search("[\u2013\u2014;!]", " ".join([s["title"], s["lead"], *s["body"], s["limits"]]))


def test_the_labels_of_a_story_belong_to_the_picture_on_the_site():
    """A label is a pixel position. When a picture moves, check each label and the text, then copy its new corner."""
    stories = json.loads((SCENES / "stories.json").read_text())
    shown = {s["id"]: json.loads((SCENES / s["id"] / "place.json").read_text())["corners"][0] for s in stories}
    assert {s["id"]: s.get("corner") for s in stories} == shown


def test_stories_only_mention_picture_years_that_exist():
    stories = json.loads((SCENES / "stories.json").read_text())
    for s in stories:
        stops = json.loads((SCENES / s["id"] / "place.json").read_text())["stops"]
        years = {p["date"][:4] for p in stops}
        text = " ".join([s["title"], s["lead"], *s["body"], s["limits"]])
        named = re.findall(r"Pick (\d{4})", text)
        for run in re.findall(r"((?:\d{4}(?:, | and |, and )?)+) (?:pictures?|photo)", text):
            named += re.findall(r"\d{4}", run)
        assert named, f"{s['id']} should mention a picture year"
        assert set(named) <= years, f"{s['id']} mentions {sorted(set(named) - years)}, and the site has {sorted(years)}"
