"""Tests for the old Landsat picture. They use made-up pictures and no network."""

import json
import urllib.error

import cv2
import fetch_open
import numpy as np
import old_landsat
import pytest
import rasterio
from old_landsat import colours, mend_lines
from PIL import Image


def ground(h=120, w=160, seed=4):
    noise = np.random.default_rng(seed).random((h, w)).astype("f4")
    base = cv2.normalize(cv2.GaussianBlur(noise, (0, 0), 6), None, 30, 80, cv2.NORM_MINMAX)
    return [np.round(base * k).astype("u1") for k in (1.0, 1.1, 0.9)]


def with_line(red):
    """Draw a tilted detector line, one row lower after every eight columns."""
    bad = red.copy()
    spot = np.zeros(red.shape, bool)
    for x in range(40, 64):
        spot[50 + (x - 40) // 8, x] = True
    bad[spot] = 140
    return bad, spot


def test_the_repair_fills_a_red_line_and_nothing_else():
    red, green, nir = ground()
    bad, spot = with_line(red)
    fixed, changed = mend_lines(bad, green, nir)
    assert np.array_equal(changed, spot)
    assert np.abs(fixed[spot].astype(int) - red[spot].astype(int)).max() <= 4
    assert np.array_equal(fixed[~spot], red[~spot])


def test_the_repair_leaves_a_red_roof_and_a_bright_runway_alone():
    red, green, nir = ground()
    red[20:23, 20:23] = 140
    for band in (red, green, nir):
        band[90, 30:80] = 150
    fixed, changed = mend_lines(red, green, nir)
    assert not changed.any()
    assert np.array_equal(fixed, red)


def test_water_is_dark_and_the_picture_has_three_colours():
    red, green, nir = ground()
    for band in (red, green, nir):
        band[:, :40] = 12
    img = colours(red, green, nir)
    assert img.shape == (120, 160, 3)
    assert img[:, :40].mean() < img[:, 60:].mean()


MSS = "LM01_L1TP_122053_19730126_02_T2"
STORE = "https://landsateuwest.blob.core.windows.net/landsat-c2/level-1/standard/mss/"
PLACES = [
    {"id": "spot", "lon": 123.93, "lat": 10.305, "pixel_m": 20, "mss": MSS},
    {"id": "far", "lon": 121.0, "lat": 15.0},
]


@pytest.fixture
def archive(tmp_path, monkeypatch):
    """Serve one made-up scene, and return a function that places it some metres east of the first place."""
    left, _, _, top = fetch_open.bounds(PLACES[0])

    def serve(east=-900, **change):
        assets = {}
        for name, band in zip(old_landsat.BANDS, ground(500, 660), strict=True):
            assets[name] = {"href": f"{STORE}{name}.tif"}
            shape = {"height": 500, "width": 660, "count": 1, "dtype": "uint8", "crs": "EPSG:32651"}
            at = fetch_open.from_origin(left + east, top + 900, 60, 60)
            with rasterio.open(tmp_path / f"{name}.tif", "w", driver="GTiff", transform=at, **shape) as out:
                out.write(band, 1)
        record = {"id": MSS, "assets": assets, **change}
        monkeypatch.setattr(fetch_open, "get_json", lambda url: {"token": "secret"} if url == old_landsat.SAS else record)

    def open_local(href):
        assert href.endswith(".tif?secret")
        return real(tmp_path / href.removeprefix(STORE).removesuffix("?secret"))

    real = rasterio.open
    monkeypatch.setattr(fetch_open.rasterio, "open", lambda href, *a, **k: real(href, *a, **k) if a else open_local(href))
    monkeypatch.setattr(fetch_open, "OUT", tmp_path / "open")
    monkeypatch.setitem(fetch_open.CONFIG, "places", PLACES)
    monkeypatch.setattr("sys.argv", ["old_landsat.py"])
    return serve


def test_a_scene_becomes_the_old_picture_of_its_place_and_of_no_other(archive, tmp_path):
    archive()
    old_landsat.main()
    assert [p.name for p in (tmp_path / "open").iterdir()] == ["spot"]
    with Image.open(tmp_path / "open" / "spot" / "then.png") as im:
        assert im.size == (1840, 1380)
    facts = json.loads((tmp_path / "open" / "spot" / "then.json").read_text())
    assert (facts["date"], facts["satellite"], facts["scenes"], facts["valid_share"]) == ("1973-01-26", "landsat-1", [MSS], 1)
    assert facts["ground"] == {"centre": [123.93, 10.305], "shift": [0, 0], "size": [1840, 1380], "pixel_m": 20}


@pytest.mark.parametrize(
    "name",
    [
        None,
        "",
        7,
        "LM01",
        f"../{MSS}",
        f"{MSS}?x=1",
        f"{MSS}\n",
        f"{MSS}/../x",
        "LC08" + MSS[4:],
        MSS * 9000,
        MSS.replace("1", "\u0661"),  # a digit of another script
        MSS.replace("19730126", "19730231"),
    ],
    ids=range(12),
)
def test_a_wrong_scene_name_stops_before_any_download(name, archive, monkeypatch):
    asked = []
    monkeypatch.setattr(fetch_open, "get_json", lambda url: asked.append(url) or {"token": "secret"})
    monkeypatch.setitem(fetch_open.CONFIG, "places", [{**PLACES[0], "mss": name}])
    with pytest.raises(SystemExit, match=r'spot: "mss" in places\.json') as stop:
        old_landsat.main()
    assert len(str(stop.value)) < 250
    assert not [url for url in asked if url != old_landsat.SAS]


@pytest.mark.parametrize(
    "change",
    [
        {"id": "LM02_L1TP_122053_19730126_02_T2"},
        *({"assets": assets} for assets in (None, {}, [], "red", 7)),
        *({"assets": dict.fromkeys(old_landsat.BANDS, band)} for band in (None, 7, [], "a.tif")),
        *(
            {"assets": {name: {"href": href} for name in old_landsat.BANDS}}
            for href in (
                None,
                "/etc/passwd",
                "http://x.blob.core.windows.net/landsat-c2/a.tif",
                "https://evil.example/landsat-c2/a.tif",
                "https://landsatevil.blob.core.windows.net/landsat-c2/a.tif",
            )
        ),
        {"assets": {name: {"href": f"https://evil.example/{STORE}a.tif"} for name in old_landsat.BANDS}},
        {"assets": {name: {"href": f"{STORE}a.tif?b=https://evil.example"} for name in old_landsat.BANDS}},
    ],
)
def test_a_wrong_record_from_the_archive_never_gets_the_token(change, archive, tmp_path, monkeypatch):
    archive(**change)
    monkeypatch.setattr(fetch_open.rasterio, "open", lambda *a, **k: pytest.fail("no band may be opened"))
    with pytest.raises(SystemExit, match=f"spot: the archive sent a wrong record for {MSS}"):
        old_landsat.main()
    assert not (tmp_path / "open").exists()


@pytest.mark.parametrize("record", [None, [], "LM01", 7])
def test_an_answer_that_is_no_record_stops_with_the_reason(record, archive, monkeypatch):
    monkeypatch.setattr(fetch_open, "get_json", lambda url: {"token": "secret"} if url == old_landsat.SAS else record)
    with pytest.raises(SystemExit, match=f"spot: the archive sent a wrong record for {MSS}"):
        old_landsat.main()


@pytest.mark.parametrize(("east", "share"), [(10_000, "7[0-9]"), (900_000, "0")])
def test_a_scene_that_does_not_cover_the_place_stops_with_the_reason(east, share, archive, tmp_path):
    archive(east)
    with pytest.raises(SystemExit, match=f"spot: {MSS} covers only {share}% of the box"):
        old_landsat.main()
    assert not (tmp_path / "open").exists()


def test_a_scene_that_is_not_in_the_archive_stops_with_its_name(archive, tmp_path, monkeypatch):
    def answer(url):
        if url == old_landsat.SAS:
            return {"token": None}
        raise urllib.error.HTTPError(url, 404, "Not Found", None, None)

    monkeypatch.setattr(fetch_open, "get_json", answer)
    with pytest.raises(SystemExit, match=f"spot: the archive has no scene {MSS}"):
        old_landsat.main()
    assert not (tmp_path / "open").exists()


def test_a_place_with_a_spy_photo_asks_the_archive_for_nothing(archive, monkeypatch):
    monkeypatch.setattr(fetch_open, "get_json", lambda url: pytest.fail("no download"))
    monkeypatch.setattr("sys.argv", ["old_landsat.py", "far"])
    old_landsat.main()
