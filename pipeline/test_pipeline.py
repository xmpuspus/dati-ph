"""Tests for the picture build. They use made-up pictures and the files in the site, and no network."""

import json
import re

import cv2
import numpy as np
import pytest
from fetch_open import CONFIG, ROOT, covers
from photo_index import row
from PIL import Image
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


def scene(x0, y0, x1, y1):
    return {"geometry": {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}}


@pytest.mark.parametrize(
    ("items", "whole"),
    [
        ([scene(0, 0, 10, 10)], True),
        ([scene(0, 0, 5, 10)], False),
        ([scene(0, 0, 5, 10), scene(4, 0, 10, 10)], True),
        ([], False),
    ],
)
def test_covers_needs_all_four_corners(items, whole):
    assert covers(items, (2, 2, 8, 8)) is whole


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
def test_each_place_is_complete_and_lined_up(pid):
    info = json.loads((SCENES / pid / "place.json").read_text())
    assert info["spy_cover"] >= 0.99
    assert info["check_2001"]["patches"] >= 25
    assert info["check_2001"]["median_m"] <= 50
    dates = [s["date"] for s in info["stops"]]
    assert dates == sorted(dates)
    assert dates[0] < "1985"
    assert dates[-1] >= "2025"
    for s in info["stops"]:
        with Image.open(SCENES / pid / s["file"]) as im:
            assert im.size == (info["width"], info["height"])


def test_stories_match_the_places_and_their_marks_fit():
    stories = json.loads((SCENES / "stories.json").read_text())
    assert [s["id"] for s in stories] == PLACES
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
