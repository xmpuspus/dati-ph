"""Checks for the atlas: app/public/atlas/index.json and its pictures."""

import json
import sys
from itertools import combinations
from pathlib import Path

from PIL import Image

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import check
import common
import numpy as np
import screen

PUBLIC = common.ROOT / "app" / "public"
INDEX = json.loads((common.SITE / "index.json").read_text())


def test_ids_are_unique_and_names_are_too():
    assert len({e["id"] for e in INDEX}) == len(INDEX)
    assert len({(e["name"], e["province"]) for e in INDEX}) == len(INDEX)


def test_every_picture_exists_at_the_page_size():
    for e in INDEX:
        for kind in ("then", "now"):
            assert Image.open(PUBLIC / e[kind].lstrip("/")).size == (1200, 900), (e["id"], kind)


def test_every_photo_passed_the_position_check():
    assert all(check.passes(e) for e in INDEX)


def test_every_place_is_inside_the_philippines():
    assert all(116.5 < e["lon"] < 127 and 4.5 < e["lat"] < 21.2 for e in INDEX)
    assert all(e["group"] == common.group(e["province"]) for e in INDEX)


def test_no_two_windows_overlap_too_much():
    centres = {e["id"]: common.metres(e["lon"], e["lat"]) for e in INDEX}
    for a, b in combinations(centres, 2):
        assert common.overlap(centres[a], centres[b]) <= common.MAX_OVERLAP, (a, b)


def test_the_game_photos_are_pointed_at_and_not_copied():
    shared = [e for e in INDEX if "game" in e]
    assert len(shared) == len(common.game_scenes())
    for e in shared:
        assert e["then"] == f"/game/scenes/{e['game']}.webp"
        assert not (common.SITE / e["id"]).exists()


def test_the_folder_stays_small():
    assert sum(p.stat().st_size for p in common.SITE.rglob("*") if p.is_file()) < 120_000_000


def test_cloud_and_water_are_told_apart_from_clear_land():
    coarse = np.random.default_rng(1).integers(40, 160, (90, 120)).astype("u1")
    ground = np.asarray(Image.fromarray(coarse).resize((1200, 900), Image.Resampling.BICUBIC))
    assert screen.cloud_share(ground, ground) < 0.02
    cloudy = ground.copy()
    cloudy[:450] = 230
    assert screen.cloud_share(cloudy, ground) > screen.MAX_CLOUD
    assert screen.land_share(ground) > 0.8
    assert screen.land_share(np.full((900, 1200), 40, "u1")) < screen.MIN_LAND
