"""Checks for the atlas: app/public/atlas/index.json and its pictures."""

import json
import sys
from itertools import combinations
from pathlib import Path

from PIL import Image

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import build
import check
import common
import game_today
import gate
import numpy as np
import publish
import pytest
import screen
import tone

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


def spot(name, kind, east, north):
    return (name, "Prov", kind, 0, 0), (500_000 + east, 1_500_000 + north)


def test_also_lists_the_towns_well_inside_the_window():
    centre = (500_000, 1_500_000)
    spots = [spot("Mid", "town", 0, 0), spot("In", "town", 3000, 2000), spot("Edge", "town", 5700, 0),
             spot("Out", "town", 9000, 0), spot("Hill", "landmark", 100, 0)]  # fmt: skip
    assert common.also(spots, centre, "Mid") == [{"name": "In", "province": "Prov"}]
    assert common.also(spots[:1], centre, "Mid") == []


def test_a_name_never_points_to_a_town_far_outside_the_picture():
    centre = (500_000, 1_500_000)
    far = spot("Narra", "town", 30_000, 33_000)
    assert common.label([far], centre) == ("45 km south-west of Narra", "Prov")
    assert common.label([far, spot("Cove", "landmark", 1000, 0)], centre)[0] == "Cove"
    assert common.label([far, spot("Near", "town", 5000, 0)], centre)[0] == "Near"


def test_a_cloud_deck_over_most_of_the_cut_is_still_cloud():
    coarse = np.random.default_rng(1).integers(40, 160, (90, 120)).astype("u1")
    ground = np.asarray(Image.fromarray(coarse).resize((1200, 900), Image.Resampling.BICUBIC))
    deck = ground.copy()
    deck[:720] = 230
    assert screen.cloud_share(deck, ground) > 0.6


def test_the_grey_levels_come_from_the_ground_and_not_from_cloud_or_sea():
    coarse = np.random.default_rng(2).integers(90, 120, (90, 120)).astype("u1")
    ground = np.asarray(Image.fromarray(coarse).resize((1200, 900), Image.Resampling.BICUBIC))
    photo, ref = ground.copy(), ground.copy()
    photo[:, :400], ref[:, :400] = 20, 20
    photo[:200, 800:] = 250
    out = np.asarray(tone.tone(photo, ref), "f4")
    land = out[300:, 500:800]
    assert np.percentile(land, 95) - np.percentile(land, 5) > 60
    assert out[50:150, 900:1100].mean() > 230


def test_publishing_stops_when_the_fit_results_are_gone(tmp_path, monkeypatch):
    monkeypatch.setattr(publish, "DATA", tmp_path)
    (tmp_path / "drawn.json").write_text(json.dumps({"a-b": {"place": "a"}}))
    with pytest.raises(SystemExit):
        publish.guard([])
    assert publish.guard([("a", {})])


def test_a_failed_read_is_not_taken_for_a_cloudy_day(tmp_path, monkeypatch):
    row = {"accepted": {"lon": 121, "lat": 15}, "reasons": [], "tried": []}
    monkeypatch.setattr(common, "save_state", lambda *a: None)

    def build(place, period, token):
        publish.UNREAD.add(place["id"])
        return {"clear_share": 0.1}

    monkeypatch.setattr(publish.fo, "build", build)
    assert "next run" in publish.recent(("x", row))[1]
    assert "accepted" in row and "closed" not in row


def test_cloud_and_water_are_told_apart_from_clear_land():
    coarse = np.random.default_rng(1).integers(40, 160, (90, 120)).astype("u1")
    ground = np.asarray(Image.fromarray(coarse).resize((1200, 900), Image.Resampling.BICUBIC))
    assert screen.cloud_share(ground, ground) < 0.02
    cloudy = ground.copy()
    cloudy[:450] = 230
    assert screen.cloud_share(cloudy, ground) > screen.MAX_CLOUD
    assert screen.land_share(ground) > 0.8
    assert screen.land_share(np.full((900, 1200), 40, "u1")) < screen.MIN_LAND


def test_plain_film_at_the_ends_is_marked_even_when_it_is_not_black():
    raw = np.random.default_rng(5).integers(60, 200, (900, 3000)).astype("u1")
    raw[:, :400], raw[:, -200:] = 65, 51
    mask = screen.film_margin(raw)
    assert mask[:, :380].all() and mask[:, -180:].all()
    assert not mask[:, 450:2750].any()


def scene(seed=6):
    coarse = np.random.default_rng(seed).integers(0, 255, (150, 200)).astype("u1")
    return Image.fromarray(coarse).resize((1800, 1350), Image.Resampling.BICUBIC)


def test_a_pair_with_a_shifted_window_fails_the_gate(tmp_path):
    ground = scene()
    ground.crop((300, 225, 1500, 1125)).save(tmp_path / "then.webp")
    ground.crop((300, 225, 1500, 1125)).save(tmp_path / "same.webp")
    ground.crop((420, 225, 1620, 1125)).save(tmp_path / "moved.webp")
    scene(7).crop((300, 225, 1500, 1125)).save(tmp_path / "other.webp")
    assert gate.judge(tmp_path / "then.webp", tmp_path / "same.webp") == "same"
    assert gate.judge(tmp_path / "then.webp", tmp_path / "moved.webp") == "shifted"
    assert abs(gate.shift(tmp_path / "then.webp", tmp_path / "moved.webp")[0]) == 1200
    assert gate.judge(tmp_path / "then.webp", tmp_path / "other.webp") == "unclear"


def test_a_moved_window_gets_a_new_recent_picture(tmp_path, monkeypatch):
    monkeypatch.setattr(publish, "WORK", tmp_path)
    (tmp_path / "open" / "x").mkdir(parents=True)
    (tmp_path / "open" / "x" / "now.png").touch()
    row = {"accepted": {"lon": 121.0, "lat": 15.0}, "today": {"centre": [121.0, 15.0]}}
    assert not publish.stale("x", row)
    row["accepted"]["lon"] = 121.01
    assert publish.stale("x", row)


def test_a_fresh_clone_makes_its_folders_and_keeps_no_empty_list(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "WORK", tmp_path)
    monkeypatch.setattr(build.thumbs, "THUMBS", tmp_path / "game" / "thumbs")
    seen = []

    def thumb(item):
        seen.append(build.thumbs.THUMBS.is_dir())
        return item[0], None  # nothing could be read

    monkeypatch.setattr(build.thumbs, "thumb", thumb)
    with pytest.raises(SystemExit):
        build.candidates()
    assert all(seen) and not (tmp_path / "candidates.json").exists()


def test_a_published_place_stays_while_the_archive_does_not_answer(tmp_path, monkeypatch):
    monkeypatch.setattr(publish, "WORK", tmp_path)
    monkeypatch.setattr(publish, "SITE", tmp_path)
    (tmp_path / "town").mkdir()
    for kind in ("then", "now"):
        (tmp_path / "town" / f"{kind}.webp").touch()
    drawn, old = {"town": {"place": "a"}}, {"town": {"id": "town"}}
    moved = {"a": {"accepted": {"lon": 121.0, "lat": 15.0}}}
    assert publish.held(drawn, moved, old) == ["town"]
    assert publish.held(drawn, {"a": {"reasons": ["cloud"]}}, old) == []


def test_a_shifted_game_pair_stops_the_publish(monkeypatch):
    monkeypatch.setattr(publish.gate, "judge", lambda then, now: "shifted")
    with pytest.raises(SystemExit):
        publish.game_pairs({"g001": {"id": "g001"}}, {})
    assert publish.game_pairs({"g001": {"id": "g001"}}, {"game g001": "steep ground"}) == []


def test_every_game_entry_shows_the_scene_that_it_names():
    scenes = {s["id"]: s for s in common.game_scenes()}
    assert game_today.stale_map(INDEX, scenes) == []
    swapped = [{"id": "x", "game": "g001", "photo": scenes["g002"]["photo"], "lon": 121, "lat": 15}]
    assert game_today.stale_map(swapped, scenes) == ["x"]


def test_every_place_on_the_map_has_a_keep_grade_for_this_window():
    graded = json.loads((common.DATA / "graded.json").read_text())
    drawn = json.loads((common.DATA / "drawn.json").read_text())
    for e in INDEX:
        if "game" not in e:
            assert graded.get(drawn[e["id"]]["place"]) == [e["photo"], e["lon"], e["lat"]], e["id"]


def test_a_pair_stretched_on_one_side_is_listed(tmp_path):
    ground = scene()
    whole = ground.crop((300, 225, 1500, 1125))
    bent = whole.copy()
    bent.paste(ground.crop((940, 225, 1540, 1125)), (600, 0))
    whole.save(tmp_path / "then.webp")
    bent.save(tmp_path / "now.webp")
    assert gate.stretched(tmp_path / "then.webp", tmp_path / "then.webp") == []
    assert len(gate.stretched(tmp_path / "then.webp", tmp_path / "now.webp")) >= 2


def test_no_published_pair_is_shifted():
    for e in INDEX:
        if "game" not in e:
            assert gate.judge(PUBLIC / e["then"].lstrip("/"), PUBLIC / e["now"].lstrip("/")) != "shifted", e["id"]
