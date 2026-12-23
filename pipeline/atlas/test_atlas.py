"""Checks for the atlas: app/public/atlas/index.json and its pictures."""

import json
import os
import shutil
import subprocess
import sys
from itertools import combinations
from pathlib import Path

from PIL import Image

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import build
import check
import common
import fetch_open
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


def test_publishing_stops_when_the_fit_results_are_gone():
    drawn = {"a-b": {"place": "a"}}
    with pytest.raises(SystemExit, match="a-b: no fit result"):
        publish.guard({}, drawn, {})
    publish.guard({"a": {"tried": [], "reasons": ["cloud"]}}, drawn, {})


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


def test_a_note_on_a_game_pair_holds_for_that_photo_and_position_only(monkeypatch):
    monkeypatch.setattr(publish.gate, "judge", lambda then, now: "shifted")
    scene = {"id": "g001", "photo": "F1", "lon": 121.0, "lat": 15.0}
    notes = {"game g001": {"frame": "F1", "lon": 121.0, "lat": 15.0, "why": "steep ground"}}
    assert publish.game_pairs({"g001": scene}, notes) == []
    for change in ({"photo": "F2"}, {"lon": 121.1}, {"lat": 15.1}):
        with pytest.raises(SystemExit, match="g001"):
            publish.game_pairs({"g001": {**scene, **change}}, notes)
    with pytest.raises(SystemExit, match="g001"):
        publish.game_pairs({"g001": scene}, {})


def test_every_game_entry_shows_the_scene_that_it_names():
    scenes = {s["id"]: s for s in common.game_scenes()}
    assert game_today.stale_map(INDEX, scenes) == []
    swapped = [{"id": "x", "game": "g001", "photo": scenes["g002"]["photo"], "lon": 121, "lat": 15}]
    assert game_today.stale_map(swapped, scenes) == ["x"]
    assert game_today.stale_map([{**swapped[0], "game": "g999"}], scenes) == ["x"], "the game dropped this photo"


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


PICKED = ["arayat-pampanga", "general-trias-cavite", "norzagaray-bulacan", "norzagaray-south-west-bulacan"]
GAME = ["g001", "g030"]
HAZE = {"frame": "D3C1218-401686F032", "why": "taken out by eye: haze"}


@pytest.fixture
def copy(tmp_path):
    """Make a new copy of the repository with four map places and two game photos. It has no tmp/atlas."""
    root = common.ROOT
    shutil.copytree(root / "pipeline", tmp_path / "pipeline", ignore=shutil.ignore_patterns("__pycache__"))
    data, site, game = (tmp_path / p for p in ("data/atlas", "app/public/atlas", "app/public/game"))
    for folder in (data, site, tmp_path / "data" / "game", game / "scenes", game / "today"):
        folder.mkdir(parents=True)
    shutil.copy(root / "data" / "places.json", tmp_path / "data")
    drawn = json.loads((common.DATA / "drawn.json").read_text())
    keys = {drawn[pid]["place"] for pid in PICKED}
    names = {"drawn": PICKED, "candidates": keys, "graded": keys, "seen": [*PICKED, "game g030"], "skip": []}
    for name, wanted in names.items():
        rows = json.loads((common.DATA / f"{name}.json").read_text())
        (data / f"{name}.json").write_text(json.dumps({k: v for k, v in rows.items() if k in wanted}))
    (data / "refusals.json").write_text(json.dumps({"far-town": ["cloud"]}))
    for path in ("data/game/scenes.json", "app/public/game/scenes.json"):
        rows = json.loads((root / path).read_text())
        (tmp_path / path).write_text(json.dumps([r for r in rows if r["id"] in GAME]))
    rows = [e for e in INDEX if e["id"] in PICKED or e.get("game") in GAME]
    (site / "index.json").write_text(json.dumps(rows, separators=(",", ":"), ensure_ascii=False) + "\n")
    for pid in PICKED:
        shutil.copytree(common.SITE / pid, site / pid)
    for sid in GAME:
        for kind in ("scenes", "today"):
            shutil.copy(common.GAME_SITE / kind / f"{sid}.webp", game / kind)
    return tmp_path


def run_publish(folder, *args):
    """Run the real command in a copy. No download can work, because the proxy does not exist."""
    env = {**os.environ} | dict.fromkeys(("http_proxy", "https_proxy"), "http://127.0.0.1:9")
    env.pop("PYTHONDONTWRITEBYTECODE", None)
    command = [sys.executable, "pipeline/atlas/publish.py", *args]
    return subprocess.run(command, cwd=folder, env=env, capture_output=True, text=True, check=False)


def files(folder):
    """Read every file, but not what Python keeps for itself."""
    return {p.relative_to(folder): p.read_bytes() for p in folder.rglob("*") if p.is_file() and p.suffix != ".pyc"}


def test_the_check_passes_in_a_new_copy_and_writes_nothing(copy):
    before = files(copy)
    done = run_publish(copy, "--check")
    assert (done.returncode, done.stdout) == (0, "6 of 6 places have what a publish needs\n"), done.stderr
    assert files(copy) == before
    assert not (copy / "tmp").exists()
    assert not list(copy.rglob("__pycache__")), "not even the files that Python keeps for itself"


def test_a_new_copy_publishes_the_same_map(copy):
    before = files(copy)
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    after = files(copy)
    assert {p: d for p, d in after.items() if p.parts[0] == "app"} == {p: d for p, d in before.items() if p.parts[0] == "app"}
    assert "pipeline/web_sizes.py" in done.stdout.splitlines()[-1]
    for name in ("drawn", "candidates", "refusals"):
        path = Path("data", "atlas", f"{name}.json")
        assert json.loads(after[path]) == json.loads(before[path]), name
    assert not list((copy / "tmp").rglob("*.jpg")), "nobody has to look at an unchanged place again"
    look = json.loads(after[Path("data/atlas/look.json")])
    assert look == ["norzagaray-south-west-bulacan"], "a person has looked at General Trias"


def test_a_note_on_a_map_pair_holds_for_that_photo_only(copy):
    change("seen", "general-trias-cavite", "frame", to="another")(copy)
    assert run_publish(copy).returncode == 0
    assert "general-trias-cavite" in json.loads((copy / "data" / "atlas" / "look.json").read_text())


@pytest.mark.parametrize("keep", [None, "{}"])
def test_every_copy_knows_the_same_windows_that_a_checker_kept(keep, tmp_path, monkeypatch):
    monkeypatch.setattr(publish, "WORK", tmp_path)
    if keep:
        (tmp_path / "keep.json").write_text(keep)
    assert "mosaic-arayat-1 D3C1218-401686A031 120.77007" in publish.graded_keep()


def change(name, *keys, to=None):
    """Return a function that changes one value in a file of data/atlas, or removes it."""

    def edit(folder):
        path = folder / "data" / "atlas" / f"{name}.json"
        whole = rows = json.loads(path.read_text())
        for key in keys[:-1]:
            rows = rows[key]
        if to is None:
            del rows[keys[-1]]
        else:
            rows[keys[-1]] = to
        path.write_text(json.dumps(whole))

    return edit


def edit_map(entry_id, **facts):
    """Return a function that changes the facts of one place in the list of the site, or takes the place out."""

    def edit(folder):
        path = folder / "app" / "public" / "atlas" / "index.json"
        rows = json.loads(path.read_text())
        rows = [{**r, **facts} if r["id"] == entry_id else r for r in rows if facts or r["id"] != entry_id]
        path.write_text(json.dumps(rows))

    return edit


OTHER_DAY = {"date": "2026-12-01", "satellite": "s", "centre": [120.77007, 15.14868]}
OTHER_WINDOW = {"date": "2025-01-06", "satellite": "sentinel-2b", "centre": [120.8, 15.14868]}


@pytest.mark.parametrize(
    ("damage", "said"),
    [
        (change("candidates", "mosaic-arayat-1"), "arayat-pampanga: no fit result"),
        (edit_map("arayat-pampanga"), "arayat-pampanga: index.json does not list it"),
        (edit_map("arayat-pampanga", lon=121.5), "arayat-pampanga: its pictures must be made again"),
        (edit_map("arayat-pampanga", today=OTHER_DAY), "arayat-pampanga: its pictures must be made again"),
        (edit_map("arayat-pampanga", today=OTHER_WINDOW), "arayat-pampanga: its pictures must be made again"),
        (change("graded", "mosaic-arayat-1"), "arayat-pampanga: graded.json has no KEEP grade"),
        (change("drawn", "arayat-pampanga"), "arayat-pampanga: drawn.json does not list it"),
        (change("skip", "mosaic-norzagaray-1", to=HAZE), "norzagaray-bulacan: taken out by eye: haze"),
    ],
)
def test_the_check_names_a_place_that_a_publish_would_lose(damage, said, copy):
    damage(copy)
    done = run_publish(copy, "--check")
    assert done.returncode == 1, done.stderr
    assert said in done.stdout
    assert "5 of 6 places have what a publish needs" in done.stdout


@pytest.mark.parametrize("data", [None, b"", b"RIFF"])
@pytest.mark.parametrize(
    ("path", "page"),
    [("atlas/arayat-pampanga/now.webp", "arayat-pampanga"), ("game/today/g030.webp", "bontoc-mountain-province")],
)
def test_a_lost_or_damaged_picture_is_found_even_when_a_note_accepts_the_pair(path, page, data, copy):
    picture = copy / "app" / "public" / path
    if data is None:
        picture.unlink()
    else:
        picture.write_bytes(data)
    done = run_publish(copy, "--check")
    assert done.returncode == 1
    assert f"{page}: " in done.stdout and "5 of 6" in done.stdout
    before = files(copy / "app")
    done = run_publish(copy)
    assert done.returncode == 1
    assert "Traceback" not in done.stderr
    assert files(copy / "app") == before


def test_the_check_does_not_pass_on_an_empty_list_of_places(copy):
    (copy / "app" / "public" / "atlas" / "index.json").write_text("[]")
    done = run_publish(copy, "--check")
    assert (done.returncode, done.stdout.splitlines()[-1]) == (1, "0 of 4 places have what a publish needs")


@pytest.mark.parametrize(
    ("path", "page"),
    [("atlas/arayat-pampanga/now.webp", "arayat-pampanga"), ("game/today/g030.webp", "bontoc-mountain-province")],
)
def test_the_check_names_a_pair_that_does_not_show_the_same_ground(path, page, copy):
    picture = copy / "app" / "public" / path
    twin = picture.with_name("then.webp") if "atlas" in path else copy / "app" / "public" / "game" / "scenes" / "g030.webp"
    Image.fromarray(np.roll(np.asarray(Image.open(twin)), 120, axis=1)).save(picture)
    change("seen", "game g030")(copy)
    done = run_publish(copy, "--check")
    assert done.returncode == 1
    assert done.stdout.startswith(f"{page}: the two pictures do not show the same ground\n5 of 6")


def test_the_check_names_a_game_photo_that_is_now_another_one(copy):
    path = copy / "app" / "public" / "game" / "scenes.json"
    rows = json.loads(path.read_text())
    rows[1]["photo"] = "another"
    path.write_text(json.dumps(rows))
    done = run_publish(copy, "--check")
    assert (done.returncode, done.stdout.splitlines()[-1]) == (1, "5 of 6 places have what a publish needs")
    assert "bontoc-mountain-province: the game shows another photo" in done.stdout


@pytest.mark.parametrize("path", ["data/atlas/candidates.json", "data/atlas/drawn.json", "app/public/atlas/index.json"])
@pytest.mark.parametrize("text", ["", "{", "null", "7", '{"mosaic-arayat-1": {}}', '{"../../far": {"lon": 1, "lat": 1}}', "[[]]"])
def test_a_damaged_file_stops_the_run_with_its_name(path, text, tmp_path, monkeypatch):
    monkeypatch.setattr(common, "DATA", tmp_path / "data" / "atlas")
    monkeypatch.setattr(common, "SITE", tmp_path / "app" / "public" / "atlas")
    for folder in (common.DATA, common.SITE):
        folder.mkdir(parents=True)
    (tmp_path / path).write_text(text)
    with pytest.raises(SystemExit, match=f"{path} is .*damaged"):
        common.published.__wrapped__()


SOUND = {"id": "a-b", "lon": 1.5, "photo": "F1"}


@pytest.mark.parametrize(
    "rows",
    [
        [{**SOUND, "id": ["a-b"]}],
        [{**SOUND, "id": None}],
        [{**SOUND, "id": "../a-b"}],
        [{**SOUND, "id": ".."}],
        [SOUND, {**SOUND, "lon": 2.5}],
        [{**SOUND, "lon": "1.5"}],
        [{**SOUND, "lon": True}],
        [{**SOUND, "photo": None}],
        [7],
    ],
)
def test_a_row_with_a_wrong_id_or_a_wrong_value_stops_the_run(rows, tmp_path):
    path, needs = tmp_path / "rows.json", {"lon": fetch_open.NUMBER, "photo": str}
    path.write_text(json.dumps([SOUND]))
    assert fetch_open.read_rows(path, list, needs) == {"a-b": SOUND}
    path.write_text(json.dumps(rows))
    with pytest.raises(SystemExit, match=r"rows\.json is damaged"):
        fetch_open.read_rows(path, list, needs)


@pytest.mark.parametrize(
    ("path", "text"),
    [
        ("data/atlas/candidates.json", "[[]]"),
        ("app/public/atlas/index.json", "[[]]"),
        ("data/atlas/seen.json", '{"game g030": "steep ground"}'),
        ("data/atlas/skip.json", '{"mosaic-arayat-1": "haze"}'),
        ("data/atlas/graded.json", '{"mosaic-arayat-1": "D3C1218-401686A031"}'),
        ("data/atlas/graded.json", '{"mosaic-arayat-1": ["D3C1218-401686A031", 120.77007, 15.14868, 0]}'),
        ("data/game/scenes.json", '[{"lon": 121.0}]'),
        ("app/public/game/scenes.json", '[{"id": "g001"}]'),
        ("tmp/atlas/state/mosaic-arayat-1.json", '{"tried": [], "reasons": [], "accepted": ["F1"]}'),
        ("tmp/atlas/state/mosaic-arayat-1.json", '{"tried": []}'),
    ],
)
def test_a_damaged_file_stops_a_publish_and_the_check(path, text, copy):
    (copy / path).parent.mkdir(parents=True, exist_ok=True)
    (copy / path).write_text(text)
    before = files(copy)
    for args in ([], ["--check"]):
        done = run_publish(copy, *args)
        assert done.returncode == 1
        assert "Traceback" not in done.stderr
        assert path in done.stderr and "damaged" in done.stderr
    assert files(copy) == before


@pytest.mark.parametrize("path", ["data/atlas/candidates.json", "data/atlas/drawn.json", "app/public/atlas/index.json"])
def test_a_lost_file_stops_a_publish_before_it_takes_a_place_out(path, copy):
    (copy / path).unlink()
    before = files(copy)
    for args in ([], ["--check"]):
        done = run_publish(copy, *args)
        assert done.returncode == 1
        assert "Traceback" not in done.stderr
        assert any(t in done.stdout + done.stderr for t in ("no fit result", "drawn.json", "index.json is missing"))
    assert files(copy) == before


def test_a_wrong_option_does_not_start_a_publish(copy):
    before = files(copy)
    assert run_publish(copy, "--chekc").returncode != 0
    assert files(copy) == before


def test_an_unchanged_place_keeps_its_name_and_pictures_when_its_neighbour_goes(copy):
    change("skip", "mosaic-norzagaray-1", to=HAZE)(copy)
    site, stays = copy / "app" / "public" / "atlas", "norzagaray-south-west-bulacan"
    before = files(site / stays)
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    rows = {r["id"]: r for r in json.loads((site / "index.json").read_text())}
    assert "norzagaray-bulacan" not in rows
    assert rows[stays] == next(e for e in INDEX if e["id"] == stays)
    assert files(site / stays) == before


def test_a_new_game_photo_of_the_same_ground_takes_the_spot_of_a_map_place(copy):
    arayat = next(e for e in INDEX if e["id"] == "arayat-pampanga")
    for path in (copy / "app" / "public" / "game" / "scenes.json", copy / "data" / "game" / "scenes.json"):
        rows = json.loads(path.read_text())
        rows[0].update(lon=arayat["lon"], lat=arayat["lat"])
        path.write_text(json.dumps(rows))
    assert "arayat-pampanga: its window overlaps a game photo" in run_publish(copy, "--check").stdout
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    rows = json.loads((copy / "app" / "public" / "atlas" / "index.json").read_text())
    assert [r.get("game") for r in rows if (r["lon"], r["lat"]) == (arayat["lon"], arayat["lat"])] == ["g001"]
    assert len(rows) == 5


NEW_DAY = "norzagaray-south-west-bulacan"


@pytest.fixture
def new_day(copy):
    """Give one place of the copy a recent picture of another day in tmp/atlas. Return that folder."""
    place, page, work = "norzagaray-bulacan", NEW_DAY, copy / "tmp" / "atlas"
    row = json.loads(json.dumps(common.published()[place]))
    lon, lat = row["accepted"]["lon"], row["accepted"]["lat"]
    for folder in (work / "state", work / "cut", work / "open" / place):
        folder.mkdir(parents=True)
    row["today"]["date"] = "2026-12-01"
    (work / "state" / f"{place}.json").write_text(json.dumps({"tried": [], "reasons": [], **row}))
    (work / "candidates.json").write_text(json.dumps({place: {"lon": lon, "lat": lat, "frames": [], "score": 0}}))
    site = copy / "app" / "public" / "atlas"
    Image.open(site / page / "then.webp").convert("L").save(work / "cut" / f"{place}.png")
    other_day = Image.open(site / page / "now.webp").convert("RGB").point([min(255, v + 40) for v in range(256)] * 3)
    other_day.save(work / "open" / place / "now.png")
    wide = Image.new("RGB", (1840, 1380))
    wide.paste(other_day, (320, 240))
    wide.save(work / "open" / place / "1990.png")
    return work


def test_a_new_recent_date_comes_with_its_own_picture(copy, new_day):
    site = copy / "app" / "public" / "atlas"
    before = files(site)
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    after = files(site)
    shown = next(r for r in json.loads(after[Path("index.json")]) if r["id"] == NEW_DAY)
    assert shown["today"]["date"] == "2026-12-01"
    assert after[Path(NEW_DAY, "now.webp")] != before[Path(NEW_DAY, "now.webp")]
    assert set(after) == set(before)
    assert {p.parts[0] for p in after if after[p] != before[p]} == {NEW_DAY, "index.json"}


def shift_a_game_pair(folder):
    path = folder / "app" / "public" / "game" / "today" / "g001.webp"
    twin = Image.open(folder / "app" / "public" / "game" / "scenes" / "g001.webp")
    Image.fromarray(np.roll(np.asarray(twin), 120, axis=1)).save(path)


def block_the_list(folder):
    """Make the last write of the site fail, as a full disk does."""
    (folder / "app" / "public" / "atlas" / "index.json.part").mkdir()


@pytest.mark.parametrize("trouble", [shift_a_game_pair, block_the_list])
def test_a_publish_that_stops_late_keeps_the_old_pictures_and_dates(trouble, copy, new_day):
    trouble(copy)
    before = files(copy / "app")
    assert run_publish(copy).returncode == 1
    after = files(copy / "app")
    assert {p: after[p] for p in before} == before


FAIL_AT_THE_LIST = """
import pathlib, runpy, sys
real = pathlib.Path.replace
def replace(self, target):
    if self.name == "index.json.part":
        raise OSError("disk trouble")
    return real(self, target)
pathlib.Path.replace = replace
sys.argv = ["publish.py"]
runpy.run_path("pipeline/atlas/publish.py", run_name="__main__")
"""


def test_a_publish_that_fails_after_the_first_new_picture_puts_the_old_one_back(copy, new_day):
    before = {folder: files(copy / folder) for folder in ("app", "data")}
    done = subprocess.run([sys.executable, "-c", FAIL_AT_THE_LIST], cwd=copy, capture_output=True, text=True, check=False)
    assert done.returncode == 1 and "disk trouble" in done.stderr
    assert {folder: files(copy / folder) for folder in ("app", "data")} == before


def test_the_check_judges_a_changed_place_as_a_publish_does(copy, new_day):
    before = files(copy)
    assert run_publish(copy, "--check").stdout == "6 of 6 places have what a publish needs\n"
    now, cut = new_day / "open" / "norzagaray-bulacan" / "now.png", new_day / "cut" / "norzagaray-bulacan.png"
    assert files(copy) == before

    sound = Image.open(now).convert("RGB")
    Image.fromarray(np.roll(np.asarray(Image.open(cut)), 120, axis=1)).convert("RGB").save(now)
    assert f"{NEW_DAY}: the two pictures do not show the same ground" in run_publish(copy, "--check").stdout
    now.unlink()
    assert f"{NEW_DAY}: its recent picture must be downloaded" in run_publish(copy, "--check").stdout
    sound.save(now)
    deck = np.array(Image.open(cut))
    deck[:720] = 230
    Image.fromarray(deck).save(cut)
    done = run_publish(copy, "--check")
    assert (done.returncode, done.stdout) == (1, f"{NEW_DAY}: cloud\n5 of 6 places have what a publish needs\n")


def test_a_new_day_or_a_new_tone_of_the_recent_picture_changes_the_mark(monkeypatch):
    row = {"accepted": {"lon": 121.0, "lat": 15.0, "frame": "F1"}, "today": {"date": "2026-01-01"}}
    before = publish.mark_of("a", row)
    assert publish.mark_of("a", {**row, "today": {"date": "2026-02-02"}}) != before
    monkeypatch.setattr(publish, "NOW_TONE", publish.NOW_TONE + 1)
    assert publish.mark_of("a", row) != before


@pytest.mark.parametrize("listed", [True, False])
def test_the_build_counts_the_published_places_in_a_new_copy(listed, tmp_path, monkeypatch):
    for module in (common, build):
        monkeypatch.setattr(module, "WORK", tmp_path)
    monkeypatch.setattr(build.thumbs, "THUMBS", tmp_path / "thumbs")
    monkeypatch.setattr(build.thumbs, "thumb", lambda item: (item[0], "a thumbnail"))
    monkeypatch.setattr(build.thumbs, "score", lambda *a: 0.1)
    monkeypatch.setattr(common, "places", lambda: [("Arayat", "Pampanga", "town", 15.15, 120.77)])
    if listed:
        (tmp_path / "candidates.json").write_text("{}")
    cands = build.candidates()
    assert ("arayat-pampanga" in cands) is not listed, "without a list, the build makes one"
    assert not set(build.open_ones(cands, [])) & set(common.published())
    assert len(build.taken_centres(cands)) == len(INDEX)
    assert build.priors(cands) == []


def test_the_working_files_come_before_the_tracked_ones(tmp_path, monkeypatch):
    monkeypatch.setattr(common, "WORK", tmp_path)
    (tmp_path / "state").mkdir()
    assert common.state("mosaic-arayat-1")["accepted"]
    refused = {"tried": [], "reasons": ["cloud"]}
    common.save_state("mosaic-arayat-1", refused)
    assert common.state("mosaic-arayat-1") == common.states()["mosaic-arayat-1"] == refused
