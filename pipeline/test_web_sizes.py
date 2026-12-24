"""Tests for the small copies of the pictures. They use made-up pictures and the files in the site, and no network."""

import json

import numpy as np
import pytest
import web_sizes
from PIL import Image

PUBLIC = web_sizes.PUBLIC
STORIES = json.loads((PUBLIC / "scenes" / "index.json").read_text())
MAP = json.loads((PUBLIC / "atlas" / "index.json").read_text())


def grey(im, size):
    return np.asarray(im.convert("L").resize(size), "f4")


def test_the_preview_shows_the_same_ground_twice_with_the_past_on_the_left():
    past = Image.new("RGB", (1840, 1380), (40, 40, 40))
    past.paste((250, 250, 250), (880, 650, 960, 730))
    today = Image.new("RGB", (1840, 1380), (90, 140, 90))
    today.paste((250, 0, 0), (880, 650, 960, 730))
    out = np.asarray(web_sizes.preview(past, today, ("1984", "2026"), (920, 690), (1200, 630))).astype(int)
    assert out.shape == (630, 1200, 3)
    left, right = out[315, 300], out[315, 900]
    assert left.min() > 220, "the white spot of the old picture is in the middle of the left half"
    assert right[0] > 200, "the red spot of today is in the middle of the right half"
    assert right[1] < 60


@pytest.mark.parametrize("centre", [(10, 10), (1830, 1370)])
def test_a_label_near_the_rim_keeps_the_preview_inside_the_picture(centre):
    flat = Image.new("RGB", (1840, 1380), (120, 120, 120))
    out = np.asarray(web_sizes.preview(flat, flat, ("1984", "2026"), centre, (1200, 630)))
    assert out[600, 20].min() > 100, "nothing outside the picture may show as black"
    assert out[600, 1180].min() > 100


@pytest.mark.parametrize("place", STORIES, ids=lambda p: p["id"])
def test_each_story_picture_has_a_fresh_copy_for_phones(place):
    for stop in place["stops"]:
        file = PUBLIC / "scenes" / place["id"] / stop["file"]
        small = file.with_name(f"{file.stem}-m.webp")
        with Image.open(file) as full, Image.open(small) as copy:
            assert copy.size == (1000, 750)
            assert np.abs(grey(full, (200, 150)) - grey(copy, (200, 150))).mean() < 3, "make the copies again"
        assert small.stat().st_size < file.stat().st_size


def test_each_page_that_people_can_share_has_a_preview():
    want = {p["id"]: web_sizes.STORY for p in STORIES} | {e["id"]: web_sizes.PLACE for e in MAP}
    assert len(want) == len(STORIES) + len(MAP), "a story and a map place must not have the same name"
    assert {f.stem for f in (PUBLIC / "share").glob("*.jpg")} == set(want)
    for name, size in want.items():
        with Image.open(PUBLIC / "share" / f"{name}.jpg") as im:
            assert im.size == size, name


@pytest.mark.parametrize("place", STORIES, ids=lambda p: p["id"])
def test_the_preview_of_a_story_names_landsat_where_there_is_no_spy_photo(place, monkeypatch):
    stories = json.loads((PUBLIC / "scenes" / "stories.json").read_text())
    story = next(s for s in stories if s["id"] == place["id"])
    real, labels = web_sizes.preview, []
    monkeypatch.setattr(web_sizes, "preview", lambda *args: labels.extend(args[2]) or real(*args))
    made = web_sizes.story_preview(place, story)
    first = next(s for s in place["stops"] if s["id"] == story.get("left", "then"))
    kind = " Landsat" if place["id"] in ("cebu", "tacloban") else ""
    assert labels == [first["date"][:4] + kind, place["stops"][-1]["date"][:4]]
    # The label stands in the top left corner, and the file on the site must have the same one.
    corner = (0, 0, 520, 90)
    with Image.open(PUBLIC / "share" / f"{place['id']}.jpg") as im:
        off = np.abs(grey(im.crop(corner), (520, 90)) - grey(made.crop(corner), (520, 90)))
    assert off.mean() < 4, "make the previews again"


def mark(x, side="now", **more):
    return {"x": x, "y": 500, "side": side, "label": "A label", **more}


@pytest.mark.parametrize(
    ("story", "x"),
    [
        ({"rest": 1068, "marks": [mark(300)]}, 1068),
        ({"marks": [mark(200, "then"), mark(900), mark(1500)]}, 810),
        ({"marks": [mark(1700, on="2001"), mark(900)]}, 810),
        ({"marks": [mark(100)]}, 460),
        ({"marks": [mark(1800)]}, 1380),
    ],
)
def test_the_line_of_a_split_picture_stands_where_the_story_rests(story, x):
    assert web_sizes.resting_x({"width": 1840}, story) == x


def test_a_split_picture_shows_the_past_on_the_left_and_today_on_the_right(tmp_path, monkeypatch):
    monkeypatch.setattr(web_sizes, "PUBLIC", tmp_path)
    folder = tmp_path / "scenes" / "spot"
    folder.mkdir(parents=True)
    greys = {"then": (60, 60, 60), "1990": (120, 120, 120), "now": (200, 200, 200)}
    for name, colour in greys.items():
        Image.new("RGB", (1840, 1380), colour).save(folder / f"{name}.webp", quality=100)
    place = {"id": "spot", "width": 1840, "stops": [{"id": n, "file": f"{n}.webp"} for n in greys]}
    for left, grey_level in ((None, 60), ("1990", 120)):
        story = {"rest": 920, "marks": [mark(1000)], **({"left": left} if left else {})}
        out = np.asarray(web_sizes.split(place, story)).astype(int)
        assert out.shape == (180, 240, 3)
        assert abs(out[:, :118] - grey_level).max() < 6
        assert abs(out[:, 122:] - 200).max() < 6
        assert (out[90, 119:122] == (0xF5, 0xCF, 0x3D)).all(), "a yellow line of three pixels at the middle"
        assert (out[90, 118] != (0xF5, 0xCF, 0x3D)).any() and (out[90, 122] != (0xF5, 0xCF, 0x3D)).any()


@pytest.mark.parametrize("place", STORIES, ids=lambda p: p["id"])
def test_each_story_has_a_fresh_split_picture(place):
    story = next(s for s in json.loads((PUBLIC / "scenes" / "stories.json").read_text()) if s["id"] == place["id"])
    file = PUBLIC / "scenes" / place["id"] / "split.webp"
    assert file.stat().st_size < 20_000
    with Image.open(file) as im:
        assert im.size == web_sizes.SPLIT
        # A fresh file differs by 0.9 at most. With the line 60 pixels away, each one differs by 3 or more.
        assert np.abs(grey(im, (60, 45)) - grey(web_sizes.split(place, story), (60, 45))).mean() < 2, "run web_sizes.py again"


def test_the_previews_show_the_pictures_on_the_site():
    jobs = web_sizes.jobs()
    for name, make in [*jobs.items()][:: max(1, len(jobs) // 40)]:
        with Image.open(PUBLIC / "share" / f"{name}.jpg") as im:
            assert np.abs(grey(im, (120, 63)) - grey(make(), (120, 63))).mean() < 3, f"{name}: make the previews again"
