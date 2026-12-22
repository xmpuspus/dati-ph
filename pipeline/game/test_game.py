"""Checks for the game data: data/game/scenes.json and its pictures."""

import json
import re
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
GAME = ROOT / "data" / "game"
SITE = ROOT / "app" / "public" / "game"
SCENES = json.loads((GAME / "scenes.json").read_text())
FIELDS = ["id", "lon", "lat", "date", "province", "town", "place", "hint", "difficulty", "source_photo", "error_m"]


def test_sixty_unique_ids_with_all_fields():
    assert len({s["id"] for s in SCENES}) == len(SCENES) == 60
    assert all(s.get(k) not in (None, "") for s in SCENES for k in FIELDS)


def test_coordinates_are_inside_the_philippines():
    assert all(116.5 < s["lon"] < 127 and 4.5 < s["lat"] < 21.2 for s in SCENES)


def test_no_two_scenes_share_a_centre():
    assert len({(round(s["lon"], 2), round(s["lat"], 2)) for s in SCENES}) == 60


def test_pictures_exist_at_game_size_and_weight():
    for s in SCENES:
        path = SITE / "scenes" / f"{s['id']}.webp"
        assert path.stat().st_size < 250_000, path
        assert Image.open(path).size == (1200, 900), path
    assert len(list((SITE / "scenes").glob("*"))) == 60


def test_the_site_list_matches_and_recent_pictures_exist():
    shown = json.loads((SITE / "scenes.json").read_text())
    assert [s["id"] for s in shown] == [s["id"] for s in SCENES]
    recent = [s for s in shown if s["today"]]
    assert len(recent) >= 55
    for s in recent:
        assert s["today"]["date"] >= "2025"
        assert Image.open(SITE / "today" / f"{s['id']}.webp").size == (1200, 900), s["id"]


def test_file_names_give_nothing_away():
    assert all(re.fullmatch(r"g\d{3}", s["id"]) for s in SCENES)


def test_hints_are_short_and_name_neither_town_nor_province():
    for s in SCENES:
        assert len(s["hint"].split()) <= 18, s["id"]
        assert s["town"].lower() not in s["hint"].lower(), s["id"]
        assert s["province"].lower() not in s["hint"].lower(), s["id"]
        assert s["difficulty"] in (1, 2, 3)
