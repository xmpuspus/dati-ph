"""Tests for the map windows that come from the mosaics. Made-up pictures, no network."""

import cv2
import map_windows as mw
import numpy as np
import pytest
from fetch_open import CONFIG, grid
from map_windows import common

PLACE = {"id": "made-up", "lon": 121.0, "lat": 15.0}


@pytest.fixture(scope="module")
def ground():
    coarse = np.random.default_rng(4).integers(60, 170, (138, 184)).astype("u1")
    grey = cv2.resize(coarse, (CONFIG["width"], CONFIG["height"]), interpolation=cv2.INTER_CUBIC)
    return grey, np.repeat(grey[..., None], 3, -1)


def town(name, x, y):
    """Put a town at a picture position of the made-up place, as common.placed() gives it."""
    t, _, _ = grid(PLACE)
    return (name, "Prov", "town", 0, 0), (t.c + x * 10, t.f - y * 10)


def spots(place, base, ref, towns, taken=(), known=(), only_new=False):
    seen = np.ones(base.shape, bool)
    found = mw.options(place, base, seen, ref, towns, list(taken), set(known), only_new)
    return [(o["x"], o["y"]) for o in found]


def test_a_window_sits_around_the_town(ground):
    grey, ref = ground
    best = spots(PLACE, grey, ref, [town("Mid", 900, 700)])[0]
    assert abs(best[0] - 900) <= 40 and abs(best[1] - 700) <= 30


def test_a_window_without_a_town_is_no_option(ground):
    grey, ref = ground
    assert spots(PLACE, grey, ref, [town("Far", 5000, 700)]) == []


def test_a_window_keeps_clear_of_the_windows_on_the_map(ground):
    grey, ref = ground
    t, _, _ = grid(PLACE)
    taken = [(t.c + 700 * 10, t.f - 500 * 10)]
    found = spots(PLACE, grey, ref, [town("Mid", 900, 700)], taken)
    assert found
    for x, y in found:
        assert common.overlap((t.c + x * 10, t.f - y * 10), taken[0]) <= 0.4


def test_a_second_window_must_add_a_town():
    def window(x, y, new):
        return ({"x": x, "y": y, "new": new}, None, None, None, None)

    windows = [window(600, 450, ["A"]), window(1240, 930, []), window(1240, 900, ["A"]), window(1240, 870, ["B"])]
    kept = mw.choose(PLACE, windows, [], set(), only_new=False)
    assert [(o["x"], o["y"], o["new"]) for o, *_ in kept] == [(600, 450, ["A"]), (1240, 870, ["B"])]
    assert [o["new"] for o, *_ in mw.choose(PLACE, windows, [], {"A"}, only_new=True)] == [["B"]]
    t, _, _ = grid(PLACE)
    beside = [(t.c + 6000, t.f - 4500)]
    assert next(o["x"] for o, *_ in mw.choose(PLACE, windows, beside, set(), only_new=False)) == 1240


def test_places_that_wait_to_be_published_count_as_covered():
    on_map = {"name": "Old", "province": "Prov", "also": [{"name": "Side", "province": "Prov"}], "lon": 120.0, "lat": 14.0}
    lon, lat = mw.lon_lat(PLACE, 900, 700)
    centres, names = mw.covered([on_map], [{"lon": lon, "lat": lat}], [town("Mid", 900, 700), town("Far", 5000, 700)])
    assert names == {("Old", "Prov"), ("Side", "Prov"), ("Mid", "Prov")}
    assert centres[0] == common.metres(120.0, 14.0)
    assert centres[1] == pytest.approx(town("Mid", 900, 700)[1], abs=5)


def test_a_window_avoids_cloud_and_ground_that_no_strip_saw(ground):
    grey, ref = ground
    cloudy = grey.copy()
    cloudy[:, :700] = 235
    towns = [town("Mid", 900, 700)]
    assert min(x for x, _ in spots(PLACE, cloudy, ref, towns)[:5]) > min(x for x, _ in spots(PLACE, grey, ref, towns))
    seen = np.ones(grey.shape, bool)
    seen[1300:] = False
    found = mw.options(PLACE, grey, seen, ref, towns, [], set(), False)
    assert found and all(o["y"] + 450 <= 1300 for o in found)


def test_a_story_place_gives_a_window_only_for_a_town_that_the_map_lacks(ground):
    grey, ref = ground
    towns = [town("Known", 900, 700), town("New", 1000, 760)]
    assert spots(PLACE, grey, ref, towns, known=[("Known", "Prov"), ("New", "Prov")], only_new=True) == []
    assert spots(PLACE, grey, ref, towns, known=[("Known", "Prov")], only_new=True)


def test_the_hand_over_row_holds_what_the_map_needs():
    option = {"x": 900, "y": 700, "land": 0.9, "cloud": 0.05, "new": ["Mid"]}
    reports = [
        {"frame": "A", "median_error_m": 20.0, "p90_error_m": 40.0, "fine_matches": 500, "share": 0.3},
        {"frame": "B", "median_error_m": 22.0, "p90_error_m": 44.0, "fine_matches": 400, "share": 0.9},
        {"frame": "C", "median_error_m": 22.0, "p90_error_m": 44.0, "fine_matches": 400, "share": 0.0},
    ]
    row = mw.row(PLACE, "mosaic-made-up-1", option, {"offset_m": 20, "blocks": 7}, reports, "1984-02-21")
    got = row["state"]["accepted"]
    assert row["candidate"]["lon"] == PLACE["lon"]
    assert (got["frame"], got["frames"], got["date"]) == ("B", ["A", "B"], "1984-02-21")
    x, y = common.metres(got["lon"], got["lat"])
    t, _, _ = grid(PLACE)
    assert abs(x - t.c - 9000) < 15 and abs(t.f - y - 7000) < 15
    assert (got["blocks"], got["offset_m"], got["cloud"]) == (7, 20, 0.05)
