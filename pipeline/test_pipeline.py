"""Tests for the picture build. They use made-up pictures and the files in the site, and no network."""

import json
import re

import align_all
import cv2
import fetch_open
import game_today
import numpy as np
import pytest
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
    assert abs(info["check_2001"]["wide_median_m"] - info["check_2001"]["median_m"]) <= 10
    assert 0 < info["check_2001"]["near_share"] <= 1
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
