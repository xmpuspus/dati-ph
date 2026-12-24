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


def test_each_place_lists_exactly_the_towns_that_lie_in_its_picture():
    spots = common.placed(common.places())
    for e in INDEX:
        centre = common.metres(e["lon"], e["lat"])
        assert e["also"] == common.also(spots, centre, e["name"].split(",")[0]), e["id"]


def test_the_table_holds_each_town_of_a_province_once():
    """GeoNames has barangays with the name of a town in the same province, and a visitor would get the wrong ground."""
    towns = [(name, province) for name, province, kind, _, _ in common.places() if kind == "town"]
    assert sorted({t for t in towns if towns.count(t) > 1}) == []
    # San Juan in Rizal is a part of Taytay. The city of San Juan is in Metro Manila.
    assert ("San Juan", "Rizal") not in towns
    assert ("San Juan", "Metro Manila") in towns


def test_the_map_uses_the_names_of_today():
    table = json.loads((common.ROOT / "data" / "places.json").read_text())
    old = {(was, province) for was, _, province in table["old_names"]}
    used = {(t["name"].split(",")[0], t["province"]) for e in INDEX for t in (e, *e["also"])}
    # Bulacan is a town and its province, and the town now writes its name as Bulakan.
    assert sorted(used & old) == []


def test_the_map_does_not_use_a_position_that_is_not_a_centre():
    centre = (500_000, 1_500_000)
    wide = spot("Wide", "area", 100, 0)
    assert common.also([wide], centre, "Mid") == []
    assert common.label([wide, spot("Mid", "town", 3000, 0)], centre)[0] == "Mid"


def test_a_place_with_the_name_of_a_town_shows_the_centre_of_that_town():
    towns = {(r[0], r[1]): at for r, at in common.placed(common.places()) if r[2] == "town"}
    for e in INDEX:
        # "Calatagan, north-west" says that it lies beside the town, so it can leave the centre out.
        if at := towns.get((e["name"], e["province"])):
            assert common.inside(common.metres(e["lon"], e["lat"]), at), e["id"]


def test_the_map_and_the_game_give_each_photo_the_same_name_and_province():
    scenes, spots = common.checked_scenes(), common.placed(common.places())
    for e in INDEX:
        if "game" not in e:
            continue
        scene, centre = scenes[e["game"]], common.metres(e["lon"], e["lat"])
        assert e["province"] == scene["province"], e["id"]
        towns = {r[0] for r, at in spots if r[2] == "town" and common.inside(centre, at)}
        same = e["name"].split(",")[0].casefold() in scene["place"].casefold() or e["name"].split(",")[0] in towns
        # People built the dam at San Roque after the old photo, and Ipo is the second reservoir in the picture of Angat.
        # A photo from the map got its label for this very entry, and test_game.py compares the two.
        assert same or e["name"] in ("San Roque Dam", "Ipo Reservoir") or e["game"] in check.map_photos(), e["id"]


def spot(name, kind, east, north):
    return (name, "Prov", kind, 0, 0), (500_000 + east, 1_500_000 + north)


def test_also_lists_the_towns_well_inside_the_window():
    centre = (500_000, 1_500_000)
    spots = [spot("Mid", "town", 0, 0), spot("In", "town", 3000, 2000), spot("Edge", "town", 5700, 0),
             spot("Out", "town", 9000, 0), spot("Hill", "landmark", 100, 0)]  # fmt: skip
    assert common.also(spots, centre, "Mid") == [{"name": "In", "province": "Prov"}]
    assert common.also(spots[:1], centre, "Mid") == []


def test_a_game_photo_does_not_list_its_town_when_the_town_lies_outside(monkeypatch):
    monkeypatch.setattr(common, "metres", lambda lon, lat: (lon, lat))
    scene = {"id": "g999", "place": "Quiet Bay", "province": "Prov", "town": "Far"}
    entry = {"lon": 500_000, "lat": 1_500_000, "scene": scene}
    publish.names([entry], [spot("Far", "town", 25_000, 0)])
    assert (entry["id"], entry["name"], entry["also"]) == ("quiet-bay-prov", "Quiet Bay", [])


def test_a_name_never_points_to_a_town_far_outside_the_picture():
    centre = (500_000, 1_500_000)
    far = spot("Narra", "town", 30_000, 33_000)
    assert common.label([far], centre) == ("45 km south-west of Narra", "Prov")
    # 8 km must not become 10 km, because the page gives every other distance in whole kilometres.
    assert common.label([spot("Narra", "town", 7_000, 4_000)], centre)[0] == "8 km south-west of Narra"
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


def test_a_note_on_a_game_pair_holds_for_that_photo_position_and_recent_picture_only(monkeypatch):
    monkeypatch.setattr(publish.gate, "judge", lambda then, now: "shifted")
    scene = {"id": "g001", "photo": "F1", "lon": 121.0, "lat": 15.0}
    now = publish.fingerprint(common.GAME_SITE / "today" / "g001.webp")
    notes = {"game g001": {"frame": "F1", "lon": 121.0, "lat": 15.0, "now": now, "why": "steep ground"}}
    assert publish.game_pairs({"g001": scene}, notes) == []
    another = {"game g001": {**notes["game g001"], "now": publish.fingerprint(common.GAME_SITE / "today" / "g002.webp")}}
    with pytest.raises(SystemExit, match="g001"):
        publish.game_pairs({"g001": scene}, another)
    for change in ({"photo": "F2"}, {"lon": 121.1}, {"lat": 15.1}):
        with pytest.raises(SystemExit, match="g001"):
            publish.game_pairs({"g001": {**scene, **change}}, notes)
    with pytest.raises(SystemExit, match="g001"):
        publish.game_pairs({"g001": scene}, {})


def test_every_game_entry_shows_the_scene_that_it_names():
    scenes = {s["id"]: s for s in common.game_scenes()}
    assert game_today.stale_map(INDEX, scenes) == []
    swapped = [{"id": "x", "game": "g001", "photo": scenes["g002"]["photo"], "date": "1984-02-21", "lon": 121, "lat": 15}]
    assert game_today.stale_map(swapped, scenes) == ["x"]
    one = next(e for e in INDEX if e.get("game") == "g001")
    assert game_today.stale_map([{**one, "date": "1970-01-01"}], scenes) == [one["id"]], "the game has another day"
    assert game_today.stale_map([{**swapped[0], "game": "g999"}], scenes) == ["x"], "the game dropped this photo"


def test_every_place_on_the_map_has_a_keep_grade_for_this_window():
    graded = json.loads((common.DATA / "graded.json").read_text())
    drawn = json.loads((common.DATA / "drawn.json").read_text())
    for e in INDEX:
        if "game" not in e:
            # A fourth value marks the recent picture that the checker saw. The first grades do not have it.
            assert (graded.get(drawn[e["id"]]["place"]) or [])[:3] == [e["photo"], e["lon"], e["lat"]], e["id"]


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


def run_publish(folder, *args, script="pipeline/atlas/publish.py"):
    """Run the real command in a copy. No download can work, because the proxy does not exist."""
    env = {**os.environ} | dict.fromkeys(("http_proxy", "https_proxy"), "http://127.0.0.1:9")
    env.pop("PYTHONDONTWRITEBYTECODE", None)
    command = [sys.executable, script, *args]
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


@pytest.mark.parametrize("fact", ["frame", "now"])
def test_a_note_on_a_map_pair_holds_for_its_two_pictures_only(fact, copy):
    change("seen", "general-trias-cavite", fact, to="another")(copy)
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
@pytest.mark.parametrize("noted", [True, False])
def test_the_check_names_a_pair_that_does_not_show_the_same_ground(noted, path, page, copy):
    """A note about the pair does not count for a picture that came later."""
    picture = copy / "app" / "public" / path
    twin = picture.with_name("then.webp") if "atlas" in path else copy / "app" / "public" / "game" / "scenes" / "g030.webp"
    Image.fromarray(np.roll(np.asarray(Image.open(twin)), 120, axis=1)).save(picture)
    if not noted:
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
        ("data/atlas/seen.json", '{"game g030": {"frame": "F1", "lon": 121.0, "lat": 15.0, "why": "steep ground"}}'),
        ("data/atlas/skip.json", '{"mosaic-arayat-1": "haze"}'),
        ("data/atlas/graded.json", '{"mosaic-arayat-1": "D3C1218-401686A031"}'),
        ("data/atlas/graded.json", '{"mosaic-arayat-1": 7}'),
        ("data/atlas/graded.json", '{"mosaic-arayat-1": ["D3C1218-401686A031", 120.77007, 15.14868, 0]}'),
        ("data/atlas/graded.json", '{"mosaic-arayat-1": ["D3C1218-401686A031", 120.77007, 15.14868, "a", "b"]}'),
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


FROM_MAP = [
    {"id": "g061", "place": "arayat-pampanga", "label": "Arayat", "hint": "A lone mountain stands in a plain.", "difficulty": 1},
    {"id": "g062", "place": "norzagaray-bulacan", "label": "Norzagaray", "hint": "A river leaves the hills.", "difficulty": 3},
]


NEAR = "norzagaray-south-west-bulacan"  # 5.6 km from the second place


def join_the_game(folder, rows):
    path = folder / "data" / "game" / "from_map.json"
    path.write_text(rows if isinstance(rows, str) else json.dumps(rows))
    return run_publish(folder, script="pipeline/game_from_map.py")


def list_of(folder, path):
    return {r["id"]: r for r in json.loads((folder / path).read_text())}


def test_a_map_place_joins_the_game_with_its_own_pictures_and_facts(copy):
    before = files(copy / "app" / "public")
    old = list_of(copy, "app/public/atlas/index.json")
    done = join_the_game(copy, FROM_MAP)
    assert done.returncode == 0, done.stderr
    after = files(copy / "app" / "public")
    for row in FROM_MAP:
        number, place = row["id"], row["place"]
        for kind, folder in (("then", "scenes"), ("now", "today")):
            assert after[Path("game", folder, f"{number}.webp")] == before[Path("atlas", place, f"{kind}.webp")]
            assert Path("atlas", place, f"{kind}.webp") not in after, "the map points at the picture of the game"
        entry = list_of(copy, "app/public/atlas/index.json")[place]
        shown = {k: v for k, v in entry.items() if k not in ("then", "now", "today", "game")}
        assert shown == {k: v for k, v in old[place].items() if k not in ("then", "now", "today")}
        assert (entry["then"], entry["game"]) == (f"/game/scenes/{number}.webp", number)
        scene = list_of(copy, "app/public/game/scenes.json")[number]
        assert (scene["label"], scene["hint"], scene["difficulty"]) == (row["label"], row["hint"], row["difficulty"])
        assert [scene[k] for k in ("lon", "lat", "date", "photo", "province")] == [
            entry[k] for k in ("lon", "lat", "date", "photo", "province")
        ]
        assert scene["today"] == entry["today"] == {k: old[place]["today"][k] for k in ("date", "satellite")}
        assert scene["town"] in ("Arayat", "Norzagaray")
        checked = list_of(copy, "data/game/scenes.json")[number]
        assert (checked["offset_m"], checked["blocks"]) == (old[place]["offset_m"], old[place]["blocks"])
    # Nothing else on the site changes.
    lists = {Path("atlas/index.json"), Path("game/scenes.json")}
    assert all(after[p] == before[p] for p in set(before) & set(after) - lists)


def test_a_photo_from_the_map_survives_each_later_step(copy):
    assert join_the_game(copy, FROM_MAP).returncode == 0
    for sid in GAME:
        for kind in ("scenes", "today"):
            (copy / "data" / "game" / kind).mkdir(exist_ok=True)
        shutil.copy(common.GAME_SITE / "scenes" / f"{sid}.webp", copy / "data" / "game" / "scenes")
        shutil.copy(common.ROOT / "data" / "game" / "today" / f"{sid}.json", copy / "data" / "game" / "today")
    joined = files(copy / "app")
    assert join_the_game(copy, FROM_MAP).returncode == 0
    assert files(copy / "app") == joined, "a second run changes nothing"
    done = run_publish(copy, "--check")
    assert (done.returncode, done.stdout) == (0, "6 of 6 places have what a publish needs\n"), done.stderr
    for script in ("pipeline/game_today.py", "pipeline/atlas/publish.py"):
        done = run_publish(copy, script=script)
        assert done.returncode == 0, done.stderr
        assert files(copy / "app") == joined, script


def test_the_work_files_of_a_place_do_not_refuse_it_after_it_joined_the_game(copy):
    state = copy / "tmp" / "atlas" / "state" / "mosaic-arayat-1.json"
    state.parent.mkdir(parents=True)
    state.write_text(json.dumps({"tried": [], "reasons": [], **common.published()["mosaic-arayat-1"]}))
    assert join_the_game(copy, FROM_MAP).returncode == 0
    joined, listed = files(copy / "app"), (copy / "data" / "atlas" / "refusals.json").read_bytes()
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    assert files(copy / "app") == joined
    assert json.loads((copy / "data" / "atlas" / "refusals.json").read_text()) == json.loads(listed)


def test_a_new_hint_reaches_the_game_and_changes_nothing_else(copy):
    assert join_the_game(copy, FROM_MAP).returncode == 0
    before = files(copy / "app")
    assert join_the_game(copy, [{**FROM_MAP[0], "hint": "Another hint."}, FROM_MAP[1]]).returncode == 0
    after = files(copy / "app")
    assert [p for p in after if after[p] != before.get(p)] == [Path("public/game/scenes.json")]
    assert list_of(copy, "app/public/game/scenes.json")["g061"]["hint"] == "Another hint."


@pytest.mark.parametrize(
    ("rows", "said"),
    [
        ([{**FROM_MAP[0], "place": "nowhere"}], "g061: the map does not have the place nowhere"),
        ([{**FROM_MAP[0], "place": "bontoc-mountain-province"}], "bontoc-mountain-province is already photo g030"),
        ([{**FROM_MAP[0], "id": "g030"}], "g030 is not a free number"),
        ([{**FROM_MAP[0], "id": "g61"}], "g61 is not a free number"),
        ([FROM_MAP[0], {**FROM_MAP[1], "place": "arayat-pampanga"}], "arayat-pampanga is in the list twice"),
        ([{**FROM_MAP[0], "hint": " "}], "g061 needs a label, a hint and a level from 1 to 3"),
        ([{**FROM_MAP[0], "difficulty": 4}], "g061 needs a label, a hint and a level from 1 to 3"),
        ([FROM_MAP[1], {**FROM_MAP[0], "id": "g063", "place": NEAR}], "g062 lies 5.6 km from g063"),
        ([FROM_MAP[0], FROM_MAP[0]], "from_map.json is damaged"),
        ("[{", "from_map.json is empty or damaged"),
        ([{"id": "g061"}], "from_map.json is damaged"),
    ],
)
def test_a_wrong_list_of_map_photos_stops_before_it_writes(rows, said, copy):
    before = files(copy)
    done = join_the_game(copy, rows)
    assert done.returncode == 1 and said in done.stderr, done.stderr
    after = files(copy)
    assert {p: after[p] for p in before} == before


@pytest.mark.parametrize(
    ("rows", "said"),
    [
        ([FROM_MAP[1]], "the list lacks g061"),
        ([{**FROM_MAP[0], "place": "general-trias-cavite"}, FROM_MAP[1]], "g061 belongs to arayat-pampanga"),
        ([*FROM_MAP, {**FROM_MAP[0], "id": "g060", "place": "general-trias-cavite"}], "g060 is not a free number"),
    ],
)
def test_the_number_of_a_photo_never_moves_to_another_place(rows, said, copy):
    assert join_the_game(copy, FROM_MAP).returncode == 0
    before = files(copy / "app")
    done = join_the_game(copy, rows)
    assert done.returncode == 1 and said in done.stderr, done.stderr
    assert files(copy / "app") == before


@pytest.mark.parametrize(
    ("rows", "said"),
    [
        ([{**FROM_MAP[0], "place": "general-trias-cavite"}, FROM_MAP[1]], "g061 is another photo in the game"),
        ([FROM_MAP[1]], "the list lacks g061"),
        ([FROM_MAP[1], {**FROM_MAP[0], "id": "g059"}], "g059 is not a free number"),
    ],
)
def test_the_number_of_a_photo_stays_taken_after_the_map_lost_the_place(rows, said, copy):
    assert join_the_game(copy, FROM_MAP).returncode == 0
    edit_map("arayat-pampanga")(copy)
    before = files(copy / "app")
    done = join_the_game(copy, rows)
    assert done.returncode == 1 and said in done.stderr, done.stderr
    assert files(copy / "app") == before


def test_a_new_number_comes_after_the_ones_that_only_the_game_still_has(copy):
    last = {**FROM_MAP[0], "id": "g070"}
    assert join_the_game(copy, [last]).returncode == 0
    entry = list_of(copy, "app/public/atlas/index.json")["arayat-pampanga"]
    del entry["game"]
    edit_map("arayat-pampanga")(copy)
    path = copy / "app" / "public" / "atlas" / "index.json"
    path.write_text(json.dumps([*json.loads(path.read_text()), entry]))
    done = join_the_game(copy, [last, FROM_MAP[1]])
    assert done.returncode == 1 and "g062 must be higher than g070" in done.stderr, done.stderr
    assert join_the_game(copy, [last]).returncode == 0, "the same place can have its number back"
    assert list_of(copy, "app/public/atlas/index.json")["arayat-pampanga"]["game"] == "g070"


def no_picture(folder):
    edit_map("arayat-pampanga", then="/atlas/index.json")(folder)


def small_picture(folder):
    path = folder / "app" / "public" / "atlas" / "arayat-pampanga" / "now.webp"
    Image.open(path).resize((600, 450)).save(path)


def cut_off_picture(folder):
    path = folder / "app" / "public" / "atlas" / "arayat-pampanga" / "now.webp"
    path.write_bytes(path.read_bytes()[:-2000])


@pytest.mark.parametrize("damage", [no_picture, small_picture, cut_off_picture])
def test_only_a_sound_picture_of_the_page_size_goes_to_the_game(damage, copy):
    damage(copy)
    before = files(copy)
    done = join_the_game(copy, FROM_MAP)
    assert done.returncode == 1 and "is not a sound picture of 1200 by 900" in done.stderr, done.stderr
    after = files(copy)
    assert {p: after[p] for p in before} == before
    assert "g061" not in list_of(copy, "app/public/game/scenes.json")


def block_the_folder(folder):
    (folder / "tmp" / "atlas").mkdir(parents=True)
    (folder / "tmp" / "atlas" / "removed").write_text("no folder")


def block_the_second_move(folder):
    (folder / "tmp" / "atlas" / "removed").mkdir(parents=True)
    (folder / "tmp" / "atlas" / "removed" / "norzagaray-bulacan").write_text("no folder")


def block_the_map_list(folder):
    (folder / "app" / "public" / "atlas" / "index.json.part").mkdir()


@pytest.mark.parametrize("trouble", [block_the_folder, block_the_second_move, block_the_map_list])
def test_a_map_photo_joins_the_game_in_one_step_or_not_at_all(trouble, copy):
    trouble(copy)
    before = {folder: files(copy / folder) for folder in ("app", "data")}
    done = join_the_game(copy, FROM_MAP)
    assert done.returncode == 1 and "Traceback" not in done.stderr, done.stderr
    before["data"][Path("game/from_map.json")] = json.dumps(FROM_MAP).encode()
    assert {folder: files(copy / folder) for folder in ("app", "data")} == before


def test_a_new_number_comes_after_the_ones_in_the_game(copy):
    assert join_the_game(copy, [{**FROM_MAP[0], "id": "g070"}]).returncode == 0
    done = join_the_game(copy, [{**FROM_MAP[0], "id": "g070"}, FROM_MAP[1]])
    assert done.returncode == 1
    assert "g062 must be higher than g070" in done.stderr


def test_a_note_about_a_pair_follows_it_into_the_game(copy):
    row = {**FROM_MAP[0], "place": "general-trias-cavite"}
    assert join_the_game(copy, [row]).returncode == 0
    notes = json.loads((copy / "data" / "atlas" / "seen.json").read_text())
    assert "game g061" in notes and "general-trias-cavite" not in notes
    assert run_publish(copy).returncode == 0
    assert "game g061" not in json.loads((copy / "data" / "atlas" / "look.json").read_text())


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


def test_a_game_photo_that_is_exactly_a_map_place_takes_its_spot(copy):
    """The daily game got the same photo at the same position without game_from_map.py."""
    arayat = next(e for e in INDEX if e["id"] == "arayat-pampanga")
    same = {k: arayat[k] for k in ("lon", "lat", "date")}
    for path, key in (("app/public/game/scenes.json", "photo"), ("data/game/scenes.json", "source_photo")):
        rows = json.loads((copy / path).read_text())
        rows[0].update({**same, key: arayat["photo"]})
        (copy / path).write_text(json.dumps(rows))
    assert "arayat-pampanga: its window overlaps a game photo" in run_publish(copy, "--check").stdout
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    rows = json.loads((copy / "app" / "public" / "atlas" / "index.json").read_text())
    assert [r.get("game") for r in rows if r["photo"] == arayat["photo"]] == ["g001"]
    assert len(rows) == 5


def test_a_publish_keeps_the_name_and_the_address_of_a_game_photo(copy):
    known = {"id": "old-address", "name": "Old name"}
    edit_map("bontoc-mountain-province", **known)(copy)
    done = run_publish(copy)
    assert done.returncode == 0, done.stderr
    rows = json.loads((copy / "app" / "public" / "atlas" / "index.json").read_text())
    assert known.items() <= next(r for r in rows if r.get("game") == "g030").items()


def test_a_publish_corrects_the_towns_of_a_place(copy):
    wrong = [{"name": "Far away", "province": "Prov"}]
    for page in ("bontoc-mountain-province", "arayat-pampanga"):
        edit_map(page, also=wrong)(copy)
    assert run_publish(copy).returncode == 0
    rows = json.loads((copy / "app" / "public" / "atlas" / "index.json").read_text())
    assert [r["also"] for r in rows] == [e["also"] for e in INDEX if e["id"] in PICKED or e.get("game") in GAME]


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


GRADE = "pipeline/atlas/grade.py"


def test_a_person_sees_a_waiting_pair_on_a_sheet_and_then_keeps_it(copy, new_day):
    place, graded = "norzagaray-bulacan", copy / "data" / "atlas" / "graded.json"
    for edit in (change("graded", place), change("drawn", NEW_DAY), edit_map(NEW_DAY)):
        edit(copy)
    done = run_publish(copy)
    assert "1 places wait for a person. Run pipeline/atlas/grade.py to see them." in done.stdout, done.stderr
    site, kept = files(copy / "app"), graded.read_bytes()

    done = run_publish(copy, "--keep", place, script=GRADE)
    assert done.returncode == 1 and f"{place} is not on a sheet" in done.stderr
    done = run_publish(copy, script=GRADE)
    assert done.returncode == 0, done.stderr
    assert place in done.stdout
    (sheet,) = (new_day / "sheets").glob("waiting*.jpg")
    assert np.asarray(Image.open(sheet).crop((0, 0, 597, 225))).std() > 20, "the sheet shows the two pictures"

    state = new_day / "state" / f"{place}.json"
    text = state.read_text()
    row = json.loads(text)
    row["accepted"]["lon"] += 0.01
    state.write_text(json.dumps(row))
    done = run_publish(copy, "--keep", place, script=GRADE)
    assert done.returncode == 1 and "has another photo or position now" in done.stderr
    state.write_text(text)
    assert (graded.read_bytes(), files(copy / "app")) == (kept, site), "nothing is written until a person keeps the pair"

    done = run_publish(copy, "--keep", place, script=GRADE)
    assert done.returncode == 0, done.stderr
    got = json.loads(text)["accepted"]
    seen = publish.fingerprint(new_day / "cut" / f"{place}.png", new_day / "open" / place / "now.png")
    assert json.loads(graded.read_text()) == {**json.loads(kept), place: [got["frame"], got["lon"], got["lat"], seen]}
    assert run_publish(copy).returncode == 0
    entries = list_of(copy, "app/public/atlas/index.json").values()
    assert [got["frame"], got["lon"]] in [[e["photo"], e["lon"]] for e in entries]


def another_day(folder, place):
    state = folder / "state" / f"{place}.json"
    row = json.loads(state.read_text())
    row["today"]["date"] = "2026-12-05"
    state.write_text(json.dumps(row))


def another_picture(folder, place):
    path = folder / "open" / place / "now.png"
    Image.open(path).point([min(255, v + 9) for v in range(256)] * 3).save(path)


def lost_picture(folder, place):
    (folder / "open" / place / "now.png").unlink()


@pytest.mark.parametrize("swap", [another_day, another_picture, lost_picture])
def test_an_approval_holds_only_for_the_recent_picture_on_the_sheet(swap, copy, new_day):
    place, graded = "norzagaray-bulacan", copy / "data" / "atlas" / "graded.json"
    for edit in (change("graded", place), change("drawn", NEW_DAY), edit_map(NEW_DAY)):
        edit(copy)
    assert run_publish(copy).returncode == 0
    assert place in run_publish(copy, script=GRADE).stdout
    kept = graded.read_bytes()
    swap(new_day, place)
    done = run_publish(copy, "--keep", place, script=GRADE)
    assert done.returncode == 1 and f"{place} has another recent picture now" in done.stderr, done.stderr
    assert graded.read_bytes() == kept


def test_a_recent_picture_that_changes_after_the_approval_waits_for_a_new_look(copy, new_day):
    place = "norzagaray-bulacan"
    for edit in (change("graded", place), change("drawn", NEW_DAY), edit_map(NEW_DAY)):
        edit(copy)
    assert run_publish(copy).returncode == 0
    assert run_publish(copy, script=GRADE).returncode == 0
    assert run_publish(copy, "--keep", place, script=GRADE).returncode == 0
    another_picture(new_day, place)
    site = files(copy / "app")
    done = run_publish(copy)
    assert "1 places wait for a person" in done.stdout, done.stderr
    assert files(copy / "app") == site, "the map does not get a picture that nobody has seen"
    assert place in run_publish(copy, script=GRADE).stdout
    assert run_publish(copy, "--keep", place, script=GRADE).returncode == 0
    assert run_publish(copy).returncode == 0
    got = json.loads((new_day / "state" / f"{place}.json").read_text())["accepted"]
    entries = list_of(copy, "app/public/atlas/index.json").values()
    assert (got["frame"], got["lon"]) in [(e["photo"], e["lon"]) for e in entries]


def test_a_published_pair_stays_until_a_person_has_seen_its_new_recent_picture(copy, new_day):
    place = "norzagaray-bulacan"
    got = json.loads((copy / "data" / "atlas" / "graded.json").read_text())[place]
    change("graded", place, to=[*got[:3], "another picture"])(copy)
    site = files(copy / "app")
    assert run_publish(copy, "--check").stdout == "6 of 6 places have what a publish needs\n"
    done = run_publish(copy)
    assert "1 places wait for a person" in done.stdout, done.stderr
    assert files(copy / "app") == site, "the page keeps the pictures that a person has seen"
    done = run_publish(copy, script=GRADE)
    assert place in done.stdout, "the sheet shows it, although its own page is on the map"
    assert run_publish(copy, "--keep", place, script=GRADE).returncode == 0
    assert run_publish(copy).returncode == 0
    assert list_of(copy, "app/public/atlas/index.json")[NEW_DAY]["today"]["date"] == "2026-12-01"


def test_a_new_copy_keeps_a_place_whose_grade_marks_the_recent_picture(copy):
    """Such a copy lacks the work files, so it cannot compare them, and it makes no picture either."""
    got = json.loads((copy / "data" / "atlas" / "graded.json").read_text())["mosaic-arayat-1"]
    change("graded", "mosaic-arayat-1", to=[*got[:3], "a mark"])(copy)
    site = files(copy / "app")
    assert run_publish(copy, "--check").stdout == "6 of 6 places have what a publish needs\n"
    assert run_publish(copy).returncode == 0
    assert files(copy / "app") == site


def test_no_sheet_shows_a_pair_that_the_map_cannot_take(copy, new_day):
    place = "norzagaray-bulacan"
    # Its ground is on the map already, in the published pair.
    change("graded", place)(copy)
    done = run_publish(copy, script=GRADE)
    assert (done.returncode, done.stdout) == (0, "no pair waits for a person\n"), done.stderr


@pytest.mark.parametrize("args", [["--keep"], ["--kep", "a"], ["a"]])
def test_a_wrong_call_of_the_grade_command_changes_nothing(args, copy):
    before = files(copy)
    done = run_publish(copy, *args, script=GRADE)
    assert done.returncode == 1 and "Usage: grade.py" in done.stderr
    assert files(copy) == before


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


WITH_A_SMALL_LIMIT = """
import sys
sys.path[:0] = ["pipeline/atlas"]
import publish
publish.BUDGET = 1_200_000
publish.main()
"""


def test_a_publish_stops_before_it_makes_the_published_pictures_worse(copy, new_day):
    before = {folder: files(copy / folder) for folder in ("app", "data")}
    done = subprocess.run([sys.executable, "-c", WITH_A_SMALL_LIMIT], cwd=copy, capture_output=True, text=True, check=False)
    assert done.returncode == 1, done.stdout
    assert "the limit is 1.2 MB" in done.stderr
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
