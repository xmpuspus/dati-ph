"""Export the real pictures behind the "how it works" figure in the README.

It runs the alignment of one strip again and keeps what the fit saw: the raw film,
the outline of the place on it, and the features that both pictures share.
app/scripts/how-figure.mjs draws the figure from these files.

Usage: figure.py PLACE FRAME OUT_FOLDER
"""

import json
import sys
from pathlib import Path

import numpy as np
import register
from fetch_open import CONFIG, ROOT
from PIL import Image

STRIP_W = 2400
PAIR_W = 900
SHOWN = 16


def spread(m, count):
    """Choose features that lie far apart, so the lines between the pictures stay readable."""
    picked = [int(np.argmax(m[:, 4]))]
    while len(picked) < count:
        gap = np.min([np.hypot(*(m[:, :2] - m[p, :2]).T) for p in picked], axis=0)
        picked.append(int(np.argmax(gap * (m[:, 4] > np.median(m[:, 4])))))
    return m[picked]


def main():
    place_id, frame, out = sys.argv[1], sys.argv[2], Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    place = next(p for p in CONFIG["places"] if p["id"] == place_id)
    kept = {}
    agree, rough_map = register.agree, register.rough_map

    def keep_fit(m, degree, start, stop):
        kept["m"], kept["k"] = agree(m, degree, start, stop)
        return kept["m"], kept["k"]

    def keep_map(*args):
        kept["h"], size = rough_map(*args)
        return kept["h"], size

    register.agree, register.rough_map = keep_fit, keep_map
    register.save_strip = lambda *args: None
    register.ALIGNED = out
    report = register.line_up(place, frame)
    if not report["ok"]:
        sys.exit(f"{frame} does not line up")

    def on_film(points):
        p = np.column_stack([points, np.ones(len(points))]) @ kept["h"].T
        return p[:, :2] / p[:, 2:]

    raw = Image.fromarray(register.film(frame).clip(0, 255).astype("u1"))
    w, h = CONFIG["width"], CONFIG["height"]
    n = 40
    edge = np.concatenate(
        [
            np.column_stack([np.linspace(0, w, n), np.zeros(n)]),
            np.column_stack([np.full(n, w), np.linspace(0, h, n)]),
            np.column_stack([np.linspace(w, 0, n), np.full(n, h)]),
            np.column_stack([np.zeros(n), np.linspace(h, 0, n)]),
        ]
    )
    ring = on_film(register.terms(edge[:, 0], edge[:, 1], 3) @ kept["k"])
    x0, y0 = np.maximum(ring.min(0) - 60, 0)
    x1, y1 = np.minimum(ring.max(0) + 60, raw.size)
    crop = raw.crop((int(x0), int(y0), int(x1), int(y1)))
    m = spread(kept["m"], SHOWN)
    film_xy = on_film(m[:, 2:4]) - (int(x0), int(y0))
    share = [
        [*(a / crop.size).round(4).tolist(), *(b / (w, h)).round(4).tolist()] for a, b in zip(film_xy, m[:, :2], strict=True)
    ]

    raw.resize((STRIP_W, round(raw.height * STRIP_W / raw.width)), Image.LANCZOS).save(out / "strip.jpg", quality=86)
    crop.resize((PAIR_W, round(crop.height * PAIR_W / crop.width)), Image.LANCZOS).save(out / "film.jpg", quality=88)
    ref = Image.open(ROOT / "data" / "open" / place_id / f"{report['reference']}.png").convert("RGB")
    ref.resize((PAIR_W, round(PAIR_W * h / w)), Image.LANCZOS).save(out / "landsat.jpg", quality=88)
    facts = {
        "place": place["name"],
        "strip": list(raw.size),
        "ring": (ring / raw.size).round(4).tolist(),
        "matches": share,
        "features": report["fine_matches"],
        "reference": report["reference"],
    }
    (out / "facts.json").write_text(json.dumps(facts) + "\n")
    print(place["name"], report["fine_matches"], "features, strip", raw.size, "crop", crop.size)


if __name__ == "__main__":
    main()
