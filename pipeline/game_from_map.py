"""Add places of the map to the daily game.

data/game/from_map.json lists them: the number of the photo, the id of the place on the
map, a label, a hint and a level from 1 to 3. The facts and both pictures come from the map,
so the script downloads nothing and makes no picture again. The pictures move to the folder
of the game, because the address of a map picture gives the answer away. The map then shows
them from there, and the place keeps its name and its address.

Every check comes first, and a step that fails later puts everything back. So a failed run
leaves the site as it is. A second run changes only the labels, the hints and the levels. The
days of the game follow the numbers. So a number never moves to another place, and a new one
must be higher than all others.

Usage: game_from_map.py
"""

import json
import math
import re
import shutil
import sys
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE / f) for f in (".", "game", "atlas")]

import check
import common
import fetch_open as fo
import game_today

PUBLIC = fo.ROOT / "app" / "public"
APART_M = 10_000  # two photos of the game must lie farther apart than this


def window(row):
    return row["photo"], row["lon"], row["lat"]


def pictures(entry):
    """Return the files of the old and the recent picture of a map entry."""
    return [PUBLIC / entry[kind].lstrip("/") for kind in ("then", "now")]


def too_near(rows, scenes, entries):
    """Return the first two photos that lie too near each other, or None."""
    shown = {number: scene for number, scene in scenes.items() if number not in rows}
    shown |= {number: entries[row["place"]] for number, row in rows.items()}
    at = {number: common.metres(e["lon"], e["lat"]) for number, e in shown.items()}
    for number in rows:
        for other, spot in at.items():
            if other != number and (gap := math.dist(at[number], spot)) <= APART_M:
                return f"{number} lies {gap / 1000:.1f} km from {other}, and photos must be more than {APART_M // 1000} km apart"
    return None


def problem(rows, picked, entries, scenes):
    """Return why the list cannot go to the game, or None. scenes holds the photos that the game shows, by number."""
    released = {e["game"]: pid for pid, e in entries.items() if "game" in e and e["game"] not in picked}
    # The map can lose a place that the game still shows. The number stays taken all the same.
    had = {number: window(scene) for number, scene in scenes.items() if number not in picked}
    highest = max([*picked, *released, *had])
    places = [row["place"] for row in rows.values()]
    for number, row in rows.items():
        place = row["place"]
        if not re.fullmatch(r"g\d{3}", number) or number in picked:
            return f"{number} is not a free number, such as g061"
        if place not in entries:
            return f"{number}: the map does not have the place {place}"
        if places.count(place) > 1:
            return f"{place} is in the list twice"
        if released.get(number, place) != place:
            return f"{number} belongs to {released[number]}, and a number never moves to another place"
        if number in had and had[number] != window(entries[place]):
            return f"{number} is another photo in the game, and a number never moves to another place"
        if entries[place].get("game", number) != number:
            return f"{place} is already photo {entries[place]['game']}"
        if number not in released and number not in had and number <= highest:
            return f"{number} must be higher than {highest}, because the days follow the numbers"
        if not row["label"].strip() or not row["hint"].strip() or row["difficulty"] not in (1, 2, 3):
            return f"{number} needs a label, a hint and a level from 1 to 3"
        for path in pictures(entries[place]):
            if fo.size_of(path) != [1200, 900]:
                return f"{number}: {path} is not a sound picture of 1200 by 900"
    if gone := sorted({*released, *had} - set(rows)):
        return f"the list lacks {' '.join(gone)}, which the game already shows"
    return too_near(rows, scenes, entries)


@contextmanager
def set_aside(places):
    """Move the map folders of these places to tmp/atlas/removed. If a later step fails, put them back.

    The game holds these pictures now. With the folders, the site would serve each one twice.
    """
    removed, there = common.WORK / "removed", [p for p in places if (common.SITE / p).exists()]
    try:
        if there:
            removed.mkdir(parents=True, exist_ok=True)
        for place in there:
            shutil.rmtree(removed / place, ignore_errors=True)
            (common.SITE / place).rename(removed / place)
        yield
    except BaseException:
        for place in there:
            if not (common.SITE / place).exists():
                (removed / place).rename(common.SITE / place)
        raise


def town_of(entry, spots):
    """Return the town that the map entry is named after, or else the nearest town of its province."""
    towns = {row[0]: at for row, at in spots if row[2] == "town" and row[1] == entry["province"]}
    name, centre = entry["name"].split(",")[0], common.metres(entry["lon"], entry["lat"])
    return name if name in towns or not towns else min(towns, key=lambda n: math.dist(towns[n], centre))


def scene_of(number, row, entry, spots):
    """Return the facts of a map place in the form of data/game/scenes.json."""
    return {
        "id": number,
        **{k: entry[k] for k in ("lon", "lat", "date")},
        "island_group": entry["group"],
        "province": entry["province"],
        "town": town_of(entry, spots),
        "place": row["label"],
        "hint": row["hint"],
        "difficulty": row["difficulty"],
        "source_photo": entry["photo"],
        "offset_m": entry["offset_m"],
        "blocks": entry["blocks"],
    }


def main():
    rows, picked = check.map_photos(), {p["id"] for p in check.ordered()}
    entries, drawn, notes = common.on_site(), common.drawn(), common.notes()
    if not rows:
        sys.exit(f"{check.GAME / 'from_map.json'} does not list any place")
    if why := problem(rows, picked, entries, {s["id"]: s for s in common.game_scenes()}):
        sys.exit(f"{why}\nNothing was written.")
    spots, made, scenes, shown = common.placed(common.places()), {}, [], []
    for number, row in sorted(rows.items()):
        place = row["place"]
        entry = entries[place]
        pair = {k: common.GAME_SITE / k / f"{number}.webp" for k in ("scenes", "today")}
        for old, path in zip(pictures(entry), pair.values(), strict=True):
            made[path] = old.read_bytes()
        today = {k: entry["today"][k] for k in ("date", "satellite")}
        note = {**today, "lon": entry["lon"], "lat": entry["lat"]}
        made[game_today.RAW / "today" / f"{number}.json"] = (json.dumps(note) + "\n").encode()
        then, now = (f"/{path.relative_to(PUBLIC)}" for path in pair.values())
        entries[place] = {**entry, "then": then, "now": now, "today": today, "game": number}
        scene = scene_of(number, row, entry, spots)
        scenes.append(scene)
        shown.append({**game_today.public(scene), "today": today})
        # The note of a person about the pair stays with it.
        if place in notes:
            notes[f"game {number}"] = notes.pop(place)
    raw, site = check.GAME / "scenes.json", common.GAME_SITE / "scenes.json"
    made[raw] = fo.json_rows([s for s in fo.read_json(raw, list) if s["id"] not in rows] + scenes)
    made[site] = fo.json_line([s for s in fo.read_json(site, list) if s["id"] not in rows] + shown)
    moved = {row["place"] for row in rows.values()}
    listed = fo.read_json(common.DATA / "candidates.json", dict)
    gone = {mark["place"] for pid, mark in drawn.items() if pid in moved}
    made[common.DATA / "seen.json"] = fo.json_rows(notes)
    made[common.DATA / "drawn.json"] = common.drawn_file({pid: mark for pid, mark in drawn.items() if pid not in moved})
    made[common.DATA / "candidates.json"] = common.candidates_file({k: v for k, v in listed.items() if k not in gone})
    made[common.SITE / "index.json"] = fo.json_line(list(entries.values()))
    with set_aside(sorted(moved)):
        fo.swap_in(made)
    print(len(picked) + len(rows), "photos in the game,", len(rows), "of them from the map")


if __name__ == "__main__":
    try:
        main()
    except OSError as e:
        sys.exit(f"The run stopped, because a file is missing or damaged: {e}")
