"""Write the chosen scenes and their facts.

Reads picks.tsv (the scenes kept after a look at each one) and the fit reports, then
writes data/game/scenes/<id>.webp and data/game/scenes.json. Each written picture is
measured with check.py, and the run fails when one does not pass.

Usage: render.py
"""

import io
import json
import sys
from pathlib import Path

import check
import fetch_open
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
GAME = ROOT / "data" / "game"
WORK = ROOT / "tmp" / "game"
SOURCES = {
    "pinatubo": "https://pubs.usgs.gov/fs/1997/fs113-97/",
    "san_roque": "https://en.wikipedia.org/wiki/San_Roque_Dam_(Philippines)",
}
LIMIT = 250_000


def tone(img):
    """Stretch the grey levels a little, without clipping much."""
    a = np.asarray(img.convert("L"), "f4")
    lo, hi = np.percentile(a, (0.5, 99.5))
    hi = max(hi, lo + 90)
    z = np.clip((a - lo) / (hi - lo), 0, 1)
    z = 0.8 * z + 0.2 * z * z * (3 - 2 * z)
    return Image.fromarray((6 + z * 242).astype("u1"))


def webp(img):
    for quality in (72, 66, 60, 54, 48, 42, 36):
        out = io.BytesIO()
        img.save(out, "WEBP", quality=quality, method=6)
        if out.tell() < LIMIT:
            break
    return out.getvalue()


def main():
    fetch_open.OUT = GAME / "open"
    cands = json.loads((GAME / "candidates.json").read_text())
    (GAME / "scenes").mkdir(parents=True, exist_ok=True)
    for old in (GAME / "scenes").glob("*.webp"):
        old.unlink()
    scenes, failed = [], []
    for number, pick in enumerate(check.ordered(), 1):
        spot = pick.pop("spot")
        fit = json.loads((WORK / "fit" / f"{spot}.json").read_text())
        scene = {
            "id": f"g{number:03d}",
            "lon": fit["lon"],
            "lat": fit["lat"],
            "date": fit["date"],
            **pick,
            "difficulty": int(pick["difficulty"]),
            "source_photo": fit["frame"],
            "error_m": fit["error_m"],
        }
        if spot in SOURCES:
            scene["source"] = SOURCES[spot]
        data = webp(tone(Image.open(WORK / "cut" / f"{spot}.png")))
        (GAME / "scenes" / f"{scene['id']}.webp").write_bytes(data)
        centre = {"id": spot, "lon": cands[spot]["lon"], "lat": cands[spot]["lat"]}
        got = check.measure(np.asarray(Image.open(io.BytesIO(data)).convert("L")), centre, fit["lon"], fit["lat"])
        scene["offset_m"], scene["blocks"] = got["offset_m"], got["blocks"]
        if not check.passes(got):
            failed.append(f"{scene['id']} {spot} blocks={got['blocks']} offset={got['offset_m']}")
        scenes.append(scene)
    (GAME / "scenes.json").write_text(json.dumps(scenes, indent=1, ensure_ascii=False) + "\n")
    print(len(scenes), "scenes written,", len(failed), "fail the check")
    for line in failed:
        print("FAIL", line)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
