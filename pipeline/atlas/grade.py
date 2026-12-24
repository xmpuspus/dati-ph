"""Show the map pairs that wait for a person, and note the ones that the person keeps.

publish.py puts a place on the map only after a person has looked at its two pictures.
Without a name, this command draws the waiting pairs on sheets in tmp/atlas/sheets, with the
id of the place under each pair. With --keep, it writes the named pairs to
data/atlas/graded.json. It takes only a pair that a sheet showed, and it stops if the photo,
the position or the recent picture has changed since.

Run publish.py first, because it fetches the recent pictures. After --keep, run it again.

Usage: grade.py | grade.py --keep place ...
"""

import concurrent.futures as cf
import json
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / f) for f in (".", "game", "atlas")]

import common
import fetch_open as fo
import gate
import publish
from common import DATA, WORK

SHOWN = WORK / "waiting.json"  # what the last sheets showed, by place
A_SHEET = 12


def shown_as(cid, row):
    """Return what a person sees of a place: the window, the day of the recent picture, and a mark of both files."""
    if publish.stale(cid, row):
        return None
    return [*publish.window_of(row), row["today"]["date"], publish.work_mark(cid)]


def pair_of(item):
    """Return the mark and the two pictures of a waiting place, or None when a publish would refuse them."""
    cid, row = item
    if publish.unfit(cid, row):
        return None
    mark = shown_as(cid, row)  # before the pictures, so a change in between cannot pass
    pair = publish.new_pictures(cid, row["accepted"])
    return None if gate.judge(*pair) == "shifted" else (mark, pair)


def waiting():
    """List the places that a person must see, with their fit.

    A place on ground that the map shows cannot join it. But the page of a place does not stand in
    the way of its own new recent picture.
    """
    graded, skip = common.graded(), common.skipped()
    taken = {pid: common.metres(e["lon"], e["lat"]) for pid, e in common.on_site([]).items()}
    page = {mark["place"]: pid for pid, mark in common.drawn().items()}
    out = []
    for cid, row in common.states().items():
        got = row.get("accepted")
        if not got or publish.checked_by_eye(cid, got, graded) or publish.skipped(cid, got, skip):
            continue
        own = page.get(cid) if publish.changed_since(cid, got, graded) else None
        if not common.crowded(common.metres(got["lon"], got["lat"]), [at for pid, at in taken.items() if pid != own]):
            out.append((cid, row))
    return out


def show():
    publish.CANDIDATES.update(common.candidates())
    fo.OUT = WORK / "open"
    items = waiting()
    unread = [cid for cid, row in items if publish.stale(cid, row)]
    items = [item for item in items if item[0] not in unread]
    with cf.ThreadPoolExecutor(6) as pool:
        pairs = [(cid, *got) for (cid, _), got in zip(items, pool.map(pair_of, items), strict=True) if got]
    if unread:
        print("without a recent picture, so run publish.py first:", *unread)
    if not pairs:
        print("no pair waits for a person")
        return
    folder = WORK / "sheets"
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("waiting*.jpg"):
        old.unlink()
    for start in range(0, len(pairs), A_SHEET):
        page = pairs[start : start + A_SHEET]
        path = folder / f"waiting{start // A_SHEET + 1:03d}.jpg"
        publish.draw_sheet([(cid, *pair) for cid, _, pair in page], path)
        print(path, *(cid for cid, _, _ in page))
    SHOWN.write_text(json.dumps({cid: mark for cid, mark, _ in pairs}) + "\n")
    print("Look at each pair. Then run grade.py --keep with the ids of the good ones.")


def keep(places):
    shown, states, graded = fo.read_json(SHOWN, dict, {}), common.states(), common.graded()
    for cid in places:
        if cid not in shown:
            sys.exit(f"{cid} is not on a sheet. Run grade.py first, and look at its pictures.\nNothing was written.")
        row = states.get(cid, {})
        if shown[cid][:3] != list(publish.window_of(row) or []):
            sys.exit(f"{cid} has another photo or position now. Run grade.py again.\nNothing was written.")
        if shown[cid] != shown_as(cid, row):
            sys.exit(f"{cid} has another recent picture now. Run grade.py again.\nNothing was written.")
    graded |= {cid: [*shown[cid][:3], shown[cid][-1]] for cid in places}
    fo.swap_in({DATA / "graded.json": (json.dumps(graded, indent=0, sort_keys=True) + "\n").encode()})
    print(len(places), "pairs kept. Now run pipeline/atlas/publish.py, which puts them on the map.")


if __name__ == "__main__":
    option, *names = sys.argv[1:] or [None]
    if (option, bool(names)) not in ((None, False), ("--keep", True)):
        sys.exit("Usage: grade.py | grade.py --keep place ...")
    keep(names) if names else show()
