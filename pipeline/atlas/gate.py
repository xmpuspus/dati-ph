"""Measure the two pictures that the site serves against each other.

The position check runs on the cut, before the site files exist. A stale recent
picture passes it. This gate sees what a visitor sees.
"""

import numpy as np
from PIL import Image

MAX_SHIFT_M = 150
CLEAR = 8  # peak of the match, in standard deviations; below this it is not a match
PIXEL_M = 20  # both pictures are read at 600 by 450


def blur(a, r):
    h, w = a.shape
    small = Image.fromarray(a.astype("f4")).resize((w // r, h // r), Image.Resampling.BOX)
    return np.asarray(small.resize((w, h), Image.Resampling.BILINEAR), "f8")


def edges(a):
    """Keep the outlines, which survive forty years and a change of camera better than grey levels."""
    g = a - blur(a, 10)
    e = g / (np.sqrt(blur(g * g, 25)) + 4)
    gy, gx = np.gradient(e)
    m = np.hypot(gx, gy)
    return m - blur(m, 15)


def load(path):
    img = Image.open(path).convert("L").resize((600, 450), Image.Resampling.LANCZOS)
    return np.asarray(img, "f8")


def shift(then, now):
    """Return how far the old picture lies from the recent one, east and south in metres, and the peak."""
    a, b = edges(load(then)), edges(load(now))
    fa, fb = np.fft.fft2(a, (900, 1200)), np.fft.fft2(b, (900, 1200))
    c = np.fft.fftshift(np.real(np.fft.ifft2(fa * np.conj(fb))))[250:651, 400:801]  # 4 km each way
    row, col = np.unravel_index(c.argmax(), c.shape)
    peak = float((c.max() - c.mean()) / c.std())
    return (int(col) - 200) * PIXEL_M, (int(row) - 200) * PIXEL_M, peak


def judge(then, now):
    """Return "same", "shifted" or "unclear"."""
    dx, dy, peak = shift(then, now)
    if max(abs(dx), abs(dy)) <= MAX_SHIFT_M:
        return "same" if peak >= CLEAR / 2 else "unclear"
    return "shifted" if peak >= CLEAR else "unclear"
