"""Make the small copies of the pictures on the site.

A phone gets each story picture at 1,000 pixels wide, which is about a third of the download.
Each story and each map place also gets one preview for shared links: the same ground twice,
the past on the left and today on the right. The row of places and the list of stories show
split.webp, one small picture with the line at the point where it rests on the page.

Run this after merge.py, game_today.py or atlas/publish.py changes a picture, and after a
change to a label or to a resting point in stories.json.

Usage: web_sizes.py
"""

import concurrent.futures as cf
import json
from functools import partial

from fetch_open import ROOT
from PIL import Image, ImageDraw, ImageFont

PUBLIC = ROOT / "app" / "public"
PHONE = (1000, 750)
STORY = (1200, 630)
PLACE = (600, 315)
SPLIT = (240, 180)
LABEL_GAP = 90  # pixels of a story picture between the resting line and the first label
INK, YELLOW, PAPER = "#0e0f0c", "#f5cf3d", "#ece8db"


def load(path):
    with Image.open(path) as im:
        return im.convert("RGB")


def preview(past, today, labels, centre, size):
    """Put two cuts of the same ground side by side, as near to the centre as the picture allows."""
    w, h = size
    half = w // 2
    # A cut of about two thirds of the height keeps both the change and its surroundings in sight.
    tall = past.height * 0.68
    wide = tall * half / h
    left = min(max(centre[0] - wide / 2, 0), past.width - wide)
    top = min(max(centre[1] - tall / 2, 0), past.height - tall)
    out = Image.new("RGB", size, INK)
    pen = ImageDraw.Draw(out)
    font = ImageFont.load_default(size=h // 11)
    for i, (im, label) in enumerate(zip((past, today), labels, strict=True)):
        cut = im.resize((half, h), Image.LANCZOS, box=(left, top, left + wide, top + tall))
        out.paste(cut, (i * half, 0))
        x, y, gap = i * half + h // 25, h // 25, h // 60
        box = pen.textbbox((x, y), label, font=font)
        pen.rectangle((box[0] - gap, box[1] - gap, box[2] + gap, box[3] + gap), fill=INK)
        pen.text((x, y), label, font=font, fill=PAPER)
    pen.rectangle((half - h // 160, 0, half + h // 160, h), fill=YELLOW)
    return out


def story_preview(place, story):
    folder = PUBLIC / "scenes" / place["id"]
    first = next(s for s in place["stops"] if s["id"] == story.get("left", "then"))
    last = place["stops"][-1]
    mark = next(m for m in story["marks"] if m["side"] == "now")
    # The other stories have a spy photo, so the preview of a place without one names Landsat.
    kind = " Landsat" if place["stops"][0]["source"] == "landsat" else ""
    labels = (first["date"][:4] + kind, last["date"][:4])
    return preview(load(folder / first["file"]), load(folder / last["file"]), labels, (mark["x"], mark["y"]), STORY)


def resting_x(place, story):
    """Return where the line of a story comes to rest, in pixels of its picture.

    Without a point of its own, the line stands just left of the first label of the newest
    picture, as the page does it, and leaves at least a quarter of the picture on each side.
    """
    if "rest" in story:
        return story["rest"]
    first = next(m for m in story["marks"] if m["side"] == "now" and m.get("on", "now") == "now")
    return min(max(first["x"] - LABEL_GAP, place["width"] / 4), place["width"] * 3 / 4)


def split(place, story):
    """Show the old picture left of the resting line and the newest one right of it."""
    folder = PUBLIC / "scenes" / place["id"]
    old = next(s for s in place["stops"] if s["id"] == story.get("left", "then"))
    past, out = (load(folder / s["file"]).resize(SPLIT, Image.LANCZOS) for s in (old, place["stops"][-1]))
    x = round(resting_x(place, story) * SPLIT[0] / place["width"])
    out.paste(past.crop((0, 0, x, SPLIT[1])), (0, 0))
    ImageDraw.Draw(out).rectangle((x - 1, 0, x + 1, SPLIT[1]), fill=YELLOW)
    return out


def place_preview(entry):
    past, today = (load(PUBLIC / entry[side].lstrip("/")) for side in ("then", "now"))
    middle = (past.width / 2, past.height / 2)
    return preview(past, today, (entry["date"][:4], entry["today"]["date"][:4]), middle, PLACE)


def jobs():
    """Return the maker of each preview, under the name of its page."""
    places = {p["id"]: p for p in json.loads((PUBLIC / "scenes" / "index.json").read_text())}
    stories = json.loads((PUBLIC / "scenes" / "stories.json").read_text())
    entries = json.loads((PUBLIC / "atlas" / "index.json").read_text())
    out = {s["id"]: partial(story_preview, places[s["id"]], s) for s in stories}
    return out | {e["id"]: partial(place_preview, e) for e in entries}


def write_preview(job):
    name, make = job
    make().save(PUBLIC / "share" / f"{name}.jpg", quality=78, optimize=True, progressive=True)


def write_phone_copy(file):
    load(file).resize(PHONE, Image.LANCZOS).save(file.with_name(f"{file.stem}-m.webp"), quality=72, method=6)


def write_split(pair):
    split(*pair).save(PUBLIC / "scenes" / pair[0]["id"] / "split.webp", quality=60, method=6)


def main():
    places = json.loads((PUBLIC / "scenes" / "index.json").read_text())
    stories = {s["id"]: s for s in json.loads((PUBLIC / "scenes" / "stories.json").read_text())}
    files = [PUBLIC / "scenes" / p["id"] / s["file"] for p in places for s in p["stops"]]
    todo = jobs()
    folder = PUBLIC / "share"
    folder.mkdir(exist_ok=True)
    for old in folder.glob("*.jpg"):
        if old.stem not in todo:
            old.unlink()
    with cf.ProcessPoolExecutor(8) as pool:
        list(pool.map(write_phone_copy, files))
        list(pool.map(write_preview, todo.items()))
        list(pool.map(write_split, [(p, stories[p["id"]]) for p in places if p["id"] in stories]))
    print(len(files), "phone copies,", len(todo), "previews,", len(places), "split pictures")


if __name__ == "__main__":
    main()
