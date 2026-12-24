"""Checks for the game data: data/game/scenes.json and its pictures."""

import json
import math
import re
import sys
from itertools import pairwise
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import align
import check

ROOT = Path(__file__).resolve().parents[2]
GAME = ROOT / "data" / "game"
SITE = ROOT / "app" / "public" / "game"
SCENES = json.loads((GAME / "scenes.json").read_text())
FIELDS = ["id", "lon", "lat", "date", "province", "town", "place", "hint", "difficulty", "source_photo", "error_m"]


def test_the_game_has_sixty_picks_and_each_listed_photo_of_the_map_with_all_fields():
    picked = [p["id"] for p in check.ordered()]
    assert len(picked) == 60
    assert [s["id"] for s in SCENES] == [*picked, *sorted(check.map_photos())], "run pipeline/game_from_map.py"
    for s in SCENES:
        # The map keeps the measured offset of a photo, and not the error of its fit.
        needs = FIELDS if s["id"] in picked else [k for k in FIELDS if k != "error_m"]
        assert all(s.get(k) not in (None, "") for k in needs), s["id"]


def test_each_photo_from_the_map_shows_its_own_place_with_the_text_of_the_list():
    entries = {e["game"]: e for e in json.loads((SITE.parent / "atlas" / "index.json").read_text()) if "game" in e}
    scenes = {s["id"]: s for s in SCENES}
    for number, row in check.map_photos().items():
        entry, scene = entries[number], scenes[number]
        assert entry["id"] == row["place"], number
        assert [scene[k] for k in ("place", "hint", "difficulty")] == [row[k] for k in ("label", "hint", "difficulty")], number
        assert [scene[k] for k in ("source_photo", "date", "lon", "lat", "province")] == [
            entry[k] for k in ("photo", "date", "lon", "lat", "province")
        ], number


def test_a_photo_from_the_map_lies_more_than_10_km_from_every_other_photo_of_the_game():
    xs, ys = check.register.transform("EPSG:4326", "EPSG:32651", [s["lon"] for s in SCENES], [s["lat"] for s in SCENES])
    at = dict(zip((s["id"] for s in SCENES), zip(xs, ys, strict=True), strict=True))
    for number in check.map_photos():
        near = [i for i in at if i != number and math.dist(at[i], at[number]) <= 10_000]
        assert not near, (number, near)


def test_the_first_new_week_is_easy_or_middle():
    first = [row["difficulty"] for _, row in sorted(check.map_photos().items())[:7]]
    assert all(level < 3 for level in first)


LAST_FIRST_DAY = "g018"  # the photo of day 60, the last of FIRST_DAYS in app/src/lib/game.ts


def test_two_days_in_a_row_never_show_the_same_province():
    """From day 61 on, the days follow the numbers."""
    province = {s["id"]: s["province"] for s in SCENES}
    days = [LAST_FIRST_DAY, *sorted(check.map_photos())]
    assert [pair for pair in pairwise(days) if province[pair[0]] == province[pair[1]]] == []


def test_a_hint_for_a_map_photo_is_short_and_names_no_town_and_no_province():
    rows = json.loads((ROOT / "data" / "places.json").read_text())["places"]
    names = {name for name, _, kind, _, _ in rows if kind == "town"} | {province for _, province, *_ in rows if province}
    # The case counts, because Bay is a town in Laguna and a bay is a plain word.
    known = re.compile(r"\b(?:" + "|".join(re.escape(name) for name in sorted(names, key=len, reverse=True)) + r")\b")
    assert known.findall("A bay near Bay, and Nueva Ecija") == ["Bay", "Nueva Ecija"]
    for number, row in check.map_photos().items():
        assert len(row["hint"].split()) <= 14, number
        assert not known.findall(row["hint"]), number


def test_each_number_stays_with_its_place():
    places = {s["id"]: s["place"] for s in SCENES}
    assert all(places[p["id"]] == p["place"] for p in check.ordered())


def with_picks(monkeypatch, folder, *lines):
    monkeypatch.setattr(check, "HERE", folder)
    (folder / "picks.tsv").write_text("".join(f"{line}\n" for line in lines))
    return [(p["id"], p["spot"]) for p in check.ordered()]


def test_a_new_pick_does_not_change_the_number_of_another_photo(tmp_path, monkeypatch):
    lines = (check.HERE / "picks.tsv").read_text().splitlines()
    before = with_picks(monkeypatch, tmp_path, *lines)
    new = "g999|new_spot|Luzon|Bataan|Samal|A place|A hint.|1"
    assert with_picks(monkeypatch, tmp_path, new, *lines[::-1]) == [*before, ("g999", "new_spot")]


@pytest.mark.parametrize("bad", ["g001", "61", "g61", ""])
def test_a_pick_without_a_number_of_its_own_stops_the_run(bad, tmp_path, monkeypatch):
    line = "|a_spot|Luzon|Bataan|Samal|A place|A hint.|1"
    with pytest.raises(SystemExit, match=r"picks\.tsv"):
        with_picks(monkeypatch, tmp_path, f"g001{line}", bad + line)


def test_every_photo_is_where_its_coordinates_say():
    for s in SCENES:
        assert s["blocks"] >= check.MIN_BLOCKS, s["id"]
        assert s["offset_m"] is not None and s["offset_m"] <= check.MAX_OFFSET_M, s["id"]


def test_the_check_tells_a_true_place_from_a_wrong_one(tmp_path, monkeypatch):
    ground = np.random.default_rng(3).integers(0, 255, (172, 230)).astype("u1")
    ground = cv2.resize(ground, (1840, 1380), interpolation=cv2.INTER_CUBIC)
    spot = {"id": "spot", "lon": 121.0, "lat": 14.0}
    (tmp_path / "spot").mkdir()
    Image.fromarray(ground).save(tmp_path / "spot" / "1990.png")
    monkeypatch.setattr(check.fetch_open, "OUT", tmp_path)
    true = check.measure(ground[240:1140, 320:1520], spot, 121.0, 14.0)
    assert check.passes(true) and true["offset_m"] <= 20
    moved = check.measure(ground[240:1140, 520:1720], spot, 121.0, 14.0)
    assert not check.passes(moved) and abs(moved["offset_m"] - 2000) <= 40
    other = np.random.default_rng(4).integers(0, 255, (113, 150)).astype("u1")
    assert not check.passes(check.measure(cv2.resize(other, (1200, 900)), spot, 121.0, 14.0))


def test_coordinates_are_inside_the_philippines():
    assert all(116.5 < s["lon"] < 127 and 4.5 < s["lat"] < 21.2 for s in SCENES)


def test_no_two_scenes_share_a_centre():
    assert len({(round(s["lon"], 2), round(s["lat"], 2)) for s in SCENES}) == len(SCENES)


def test_pictures_exist_at_game_size_and_weight():
    for s in SCENES:
        path = SITE / "scenes" / f"{s['id']}.webp"
        assert path.stat().st_size < 250_000, path
        assert Image.open(path).size == (1200, 900), path
    assert len(list((SITE / "scenes").glob("*"))) == len(SCENES)


def test_the_site_list_matches_and_recent_pictures_exist():
    shown = json.loads((SITE / "scenes.json").read_text())
    assert [s["id"] for s in shown] == [s["id"] for s in SCENES]
    recent = [s for s in shown if s["today"]]
    assert len(recent) >= len(SCENES) - 5
    for s in recent:
        assert s["today"]["date"] >= "2025"
        assert Image.open(SITE / "today" / f"{s['id']}.webp").size == (1200, 900), s["id"]


def test_file_names_give_nothing_away():
    assert all(re.fullmatch(r"g\d{3}", s["id"]) for s in SCENES)


def test_hints_name_no_colour_because_the_photo_is_grey():
    for s in SCENES:
        assert not re.search(r"\b(green|blue|brown|red|yellow)\b", s["hint"], re.IGNORECASE), s["id"]


def test_a_download_failure_is_tried_again_later(tmp_path, monkeypatch):
    monkeypatch.setattr(align, "WORK", tmp_path)
    (tmp_path / "fit").mkdir()

    def offline(*a):
        raise TimeoutError("offline")

    monkeypatch.setattr(align, "attempt", offline)
    item = ("spot", {"lon": 121, "lat": 14, "frames": [[1, "F1"]]}, {"F1": {}})
    assert align.work(item)[1].startswith("not read")
    assert not (tmp_path / "fit" / "spot.json").exists()
    monkeypatch.setattr(align, "attempt", lambda *a: "no match")
    assert align.work(item)[1] == "failed"
    assert align.work(item)[1] == "have"


def test_an_unread_landsat_picture_is_not_a_failed_fit(tmp_path, monkeypatch):
    monkeypatch.setattr(align.fetch_open, "OUT", tmp_path)
    monkeypatch.setitem(align.TOKEN, "sas", "t")
    monkeypatch.setattr(align.fetch_open, "build", lambda *a: {"error": "could not read 3 of 3 days"})
    with pytest.raises(OSError, match="could not read"):
        align.reference({"id": "spot"}, {"id": "1990"})
    monkeypatch.setattr(align.fetch_open, "build", lambda *a: {"error": "no scene in 0 days"})
    assert align.reference({"id": "spot"}, {"id": "1990"}) is None


def test_hints_are_short_and_name_neither_town_nor_province():
    for s in SCENES:
        assert len(s["hint"].split()) <= 18, s["id"]
        assert s["town"].lower() not in s["hint"].lower(), s["id"]
        assert s["province"].lower() not in s["hint"].lower(), s["id"]
        assert s["difficulty"] in (1, 2, 3)
