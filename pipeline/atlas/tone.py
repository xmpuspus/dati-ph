"""Set the grey levels of an old photo from its ground, not from its cloud or sea.

No sharpening and no local contrast: both can turn film grain into false fields.
"""

import cv2
import numpy as np
import screen
from PIL import Image

VERSION = 5
STEP = 8  # grey levels; a smaller step than this is left alone
REACH = 110  # pixels; haze that changes over a shorter distance than this stays
MIN_SPAN = 45  # grey levels; a narrower stretch than this would blow up the grain


def ground_mask(cut, ref):
    """Mark the land without cloud, at the size of the cut."""
    small = screen.small(ref)
    spread = np.sqrt(np.maximum(cv2.blur(small * small, (7, 7)) - cv2.blur(small, (7, 7)) ** 2, 0))
    land = cv2.medianBlur((spread > 5).astype("u1"), 5)
    cloud = cv2.dilate(screen.cloud_mask(cut, ref), np.ones((3, 3), "u1"))
    size = (cut.shape[1], cut.shape[0])
    mask = cv2.resize(land & (1 - cloud), size, interpolation=cv2.INTER_NEAREST) > 0
    if mask.mean() < 0.05:
        mask = cv2.resize(1 - cloud, size, interpolation=cv2.INTER_NEAREST) > 0
    return mask


def even(a, ground):
    """Take out most of the slow change in haze, judged on the ground alone.

    merge.even does this for the story photos. It has no ground to judge by far out
    at sea, and it would lift the sea there, so this copy falls back to no change.
    """
    top = np.percentile(a[ground], 92)
    lit = np.where(ground, np.minimum(a, top), 0).astype("f4")
    level = float(lit[ground].mean())
    weight = cv2.GaussianBlur(ground.astype("f4"), (0, 0), REACH)
    slow = (cv2.GaussianBlur(lit, (0, 0), REACH) + 0.05 * level) / (weight + 0.05)
    return a - 0.75 * (slow - level)


def join_out(a, ref):
    """Take out one straight step in tone that the ground does not show: a scanner join.

    A join runs nearly top to bottom and keeps one sign along almost all of its
    length. The same line on the Landsat picture must be flat.
    """
    h, w = a.shape
    best = (0.0, 0, 0.0)
    for lean in np.linspace(-0.15, 0.15, 13):
        shear = np.float32([[1, lean, -lean * h / 2], [0, 1, 0]])
        flags = cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP
        s, r = (cv2.warpAffine(x, shear, (w, h), flags=flags, borderMode=cv2.BORDER_REPLICATE) for x in (a, ref))
        steps = [cv2.blur(x, (12, 1))[:, 24:] - cv2.blur(x, (12, 1))[:, :-24] for x in (s, r)]
        size, ground = (np.median(d, axis=0) for d in steps)
        same = (np.sign(steps[0]) == np.sign(size)).mean(0)
        score = np.where((same > 0.85) & (np.abs(ground) < 3), np.abs(size), 0)
        score[:60] = score[-60:] = 0
        i = int(score.argmax())
        if score[i] > best[0]:
            best = (float(score[i]), i + 12, float(lean), float(size[i]))
    if best[0] < STEP:
        return a
    _, column, lean, size = best
    x = np.arange(w, dtype="f4")[None] - (column + lean * (np.arange(h, dtype="f4")[:, None] - h / 2))
    return a + np.where(x < 0, 0.5, -0.5) * size


def tone(cut, ref):
    a = np.asarray(cut, "f4")
    grey = np.asarray(ref, "f4")
    if grey.ndim == 3:
        grey = cv2.cvtColor(grey, cv2.COLOR_RGB2GRAY)
    a = join_out(a, grey)
    ground = ground_mask(np.asarray(cut), np.asarray(ref))
    a = even(a, ground)
    low, high = np.percentile(a[ground], (0.5, 99.3))
    z = (a - low) / max(high - low, MIN_SPAN)
    middle = float(np.clip(np.median(z[ground]), 0.05, 0.95))
    gamma = float(np.clip(np.log(0.45) / np.log(middle), 0.5, 1.4))
    out = 16 + 222 * np.clip(z, 0, 1) ** gamma + 17 * np.clip(z - 1, 0, 1)  # cloud goes on to white
    return Image.fromarray(np.clip(out, 0, 255).astype("u1"))


def detail(cut, ref):
    """How far the shapes on the ground stand above the film grain. Haze lowers it."""
    a = np.asarray(cut, "f4")
    ground = ground_mask(np.asarray(cut), np.asarray(ref))
    fine = cv2.GaussianBlur(a, (0, 0), 1)
    shapes = cv2.GaussianBlur(a, (0, 0), 2) - cv2.GaussianBlur(a, (0, 0), 12)
    return float(shapes[ground].std() / max(float((a - fine)[ground].std()), 1e-3))
