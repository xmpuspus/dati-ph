"""Judge a cut photo by machine: how much is cloud, and how much is land.

Both use the Landsat picture of the same ground, which is clear of cloud.
"""

import cv2
import numpy as np

# The cloud measure reads low on thick cloud. On the game photos, 0.17 by this
# measure matches about a quarter of the picture under cloud.
MAX_CLOUD = 0.17
MIN_LAND = 0.15
RIM = 20
# A photo is too hazy when the shapes on its ground hardly stand above the grain,
# and the grey levels of the ground stay close together even after the new tone.
# The limit comes from pairs that a checker graded. Other hazy ones are in data/atlas/skip.json.
MIN_DETAIL, MIN_SPREAD = 3.2, 71


def small(img):
    if img.ndim == 3:
        img = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    return cv2.resize(img, (300, 225), interpolation=cv2.INTER_AREA).astype("f4")


def land_share(ref):
    """Share of the ground with texture. Open water is smooth, and land is not."""
    a = small(ref)
    spread = np.sqrt(np.maximum(cv2.blur(a * a, (7, 7)) - cv2.blur(a, (7, 7)) ** 2, 0))
    return float((cv2.medianBlur((spread > 5).astype("u1"), 5) > 0).mean())


def film_margin(raw):
    """Mark the plain film at both ends of a preview. It is flat, but not always dark."""
    middle = raw[200:-200]
    spread = np.percentile(middle, 90, axis=0) - np.percentile(middle, 10, axis=0)
    textured = np.convolve(spread > 12, np.ones(30), "valid") >= 30
    mask = np.zeros(raw.shape, "u1")
    if textured.any():
        first = int(textured.argmax())
        last = raw.shape[1] - int(textured[::-1].argmax())
        # The film's faint rim runs a few columns into the picture.
        if first:
            mask[:, : min(first + RIM, 1500)] = 1
        if last < raw.shape[1]:
            mask[:, max(last - RIM, raw.shape[1] - 1500) :] = 1
    return mask


def cloud_mask(photo, ref):
    """Mark, at 300 by 225, what is bright and shows none of the ground's detail."""
    a, r = small(photo), small(ref)
    ha, hr = a - cv2.blur(a, (25, 25)), r - cv2.blur(r, (25, 25))

    def mean(x):
        return cv2.blur(x, (11, 11))

    cov = mean(ha * hr) - mean(ha) * mean(hr)
    spread = (mean(ha * ha) - mean(ha) ** 2) * (mean(hr * hr) - mean(hr) ** 2)
    lost = cv2.blur(cov / np.sqrt(np.maximum(spread, 1e-3)), (7, 7)) < 0.2
    soft = cv2.GaussianBlur(a, (0, 0), 1)
    low, middle, high = np.percentile(soft, [3, 40, 97])
    # Under a deck over most of the cut, the middle value is cloud too, so it has a ceiling.
    bright = soft > max(low + 0.45 * (high - low), min(middle, low + 50) + 18)
    return cv2.morphologyEx((bright & lost).astype("u1"), cv2.MORPH_OPEN, np.ones((3, 3), "u1"))


def cloud_share(photo, ref):
    return float(cloud_mask(photo, ref).mean())
