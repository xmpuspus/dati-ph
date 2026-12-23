"""Measure the two pictures that the site serves against each other.

The position check runs on the cut, before the site files exist. A stale recent
picture passes it. This gate sees what a visitor sees.
"""

import cv2
import numpy as np
import register
from PIL import Image

MAX_SHIFT_M = 150
CLEAR = 8  # peak of the match, in standard deviations; below this it is not a match
PIXEL_M = 20  # both pictures are read at 600 by 450
CLEAR_PEAK, CLEAR_LEAD = 0.22, 0.05  # when one ninth of a pair has a clear best position
FAR_M = 250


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


REACH = 60  # pixels of 20 m that a block may move each way


def blocks(then, now):
    """Return the shift in metres, the peak and its lead over the next, for each ninth of the pair.

    A picture can fit as a whole while one side of it is stretched. This reads the
    grey levels as check.py does, which finds far more clear blocks than outlines do.
    """
    best = []
    for soft in (0, 2.5, 4):
        a, b = (load(path).astype("f4") for path in (then, now))
        if soft:
            a, b = (cv2.GaussianBlur(x, (0, 0), soft) for x in (a, b))
        a, b = register.flatten(a, 25), register.flatten(b, 25)
        wide = cv2.copyMakeBorder(b, REACH, REACH, REACH, REACH, cv2.BORDER_CONSTANT)
        out = []
        for y in range(0, 450, 150):
            for x in range(0, 600, 200):
                block = a[y : y + 150, x : x + 200]
                if block.std() < 0.2:
                    continue
                area = wide[y : y + 150 + 2 * REACH, x : x + 200 + 2 * REACH]
                score = cv2.matchTemplate(area, block, cv2.TM_CCOEFF_NORMED)
                _, peak, _, (col, row) = cv2.minMaxLoc(score)
                rest = score.copy()
                rest[max(0, row - 8) : row + 9, max(0, col - 8) : col + 9] = -1
                away = float(np.hypot(col - REACH, row - REACH)) * PIXEL_M
                out.append((away, float(peak), float(peak - rest.max())))
        if sum(map(clear, out)) >= sum(map(clear, best)):
            best = out
    return best


def clear(block):
    return block[1] > CLEAR_PEAK and block[2] > CLEAR_LEAD


def stretched(then, now):
    """Return the clear blocks that lie far off. Two or more mean a stretched photo, or steep ground."""
    return [round(b[0]) for b in blocks(then, now) if clear(b) and b[0] > FAR_M]
