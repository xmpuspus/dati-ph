"""Tests for the picture build. They use made-up pictures and the files in the site, and no network."""

import json
import re

import align_all
import cv2
import fetch_open
import game_today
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


@pytest.mark.parametrize("east", [150, -800])
def test_a_wide_strip_lines_up_through_the_swing_of_the_camera(tmp_path, monkeypatch, east):
    monkeypatch.setitem(CONFIG, "width", 1000)
    monkeypatch.setitem(CONFIG, "height", 760)
    place = {"id": "far", "lon": 125.9, "lat": 7.0}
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
    assert report["detail_m"] == 21, "288 km on 14,000 columns"
    img, seen = register.load_strip(tmp_path / "aligned" / "far", "W1")
    assert seen.mean() > 0.95
    assert np.corrcoef(img[seen], truth[seen])[0, 1] > 0.95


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

    monkeypatch.setattr(fetch_open, "candidates", lambda place, period: [("1992-01-26", [{"id": "a"}])])
    monkeypatch.setattr(fetch_open, "read", refuse)
    monkeypatch.setattr(fetch_open.time, "sleep", lambda s: None)
    row = fetch_open.build(CONFIG["places"][0], {"id": "1994", "source": "landsat"}, None)
    assert "could not read 1 of 1" in row["error"]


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


@pytest.mark.parametrize("bad", [{"offset_m": 200, "blocks": 9}, {"offset_m": 10, "blocks": 2}, {"offset_m": None, "blocks": 0}])
def test_the_site_refuses_a_game_photo_that_failed_its_check(bad, tmp_path, monkeypatch):
    monkeypatch.setattr(game_today, "RAW", tmp_path)
    monkeypatch.setattr(game_today, "SITE", tmp_path / "site")
    (tmp_path / "scenes.json").write_text(json.dumps([{"id": "g001", "lon": 121.0, "lat": 14.0, **bad}]))
    monkeypatch.setattr(game_today, "today", lambda scene: None)
    monkeypatch.setattr("sys.argv", ["game_today.py"])
    with pytest.raises(SystemExit, match="g001"):
        game_today.main()
    assert not (tmp_path / "site" / "scenes.json").exists()


def test_only_a_dark_recent_picture_gets_lighter():
    grey = np.random.default_rng(2).integers(0, 90, (60, 80, 3), "u1")
    dark, normal = Image.fromarray(grey // 2), Image.fromarray(grey + 60)
    assert np.percentile(np.asarray(game_today.lift(dark).convert("L")), 85) > 60
    assert game_today.lift(dark).getpixel((0, 0)) >= dark.getpixel((0, 0))
    assert game_today.lift(normal) is normal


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
    assert info["spy_cover"] >= 0.99
    assert info["check_2001"]["patches"] >= 25
    assert info["check_2001"]["median_m"] <= 50
    assert abs(info["check_2001"]["wide_median_m"] - info["check_2001"]["median_m"]) <= 10
    assert 0 < info["check_2001"]["near_share"] <= 1
    dates = [s["date"] for s in info["stops"]]
    assert dates == sorted(dates)
    assert dates[0] < "1985"
    assert dates[-1] >= "2025"
    for s in info["stops"]:
        with Image.open(SCENES / pid / s["file"]) as im:
            assert im.size == (info["width"], info["height"])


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
