#!/usr/bin/env python3
"""Pull the medium-grey slacks out of the MUSINSA look-book frames.

The shop photographs this pair on a model rather than as a flat lay, so the job
here is the same as for the denim but the boundaries come from the person: the
knit sweater above the band and the black loafers below the hem are cut away by
the rows this file fixes for each frame, the model's hand is painted out of the
cloth it covers, and the per-row silhouette / leg gap is read from what is left.

Everything downstream (atlas, GLB) is built from these pixels, so the job here
is only to be faithful: keep the real colour and grain, and measure the per-row
edges the unwrap needs.
"""
import json, pathlib
import numpy as np
import cv2
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
PHOTOS = pathlib.Path('/workspace/downloads/musinsa-5746364')
OUT = ROOT / '.devtest' / 'photo-slacks'
OUT.mkdir(parents=True, exist_ok=True)

# (file, waistband top row, hem row, crotch row or None, x window)
FRAMES = {
    'front': dict(file='5746364_17701045604308_big.jpg', top=178, hem=1662, crotch=636,
                  hand=(1023, 566, 1123, 675), cap=[(178, 620, 1030)],
                  arm=(178, 700, 968)),
    'back': dict(file='detail_5746364_17701045681370_big.jpg', top=186, hem=1584, crotch=None,
                 hand=None, cap=[], arm=None),
}
LUMA = np.array([.213, .715, .072], np.float32)


def skin_mask(rgb):
    """The model's hand on the cloth: warm and bright, unlike the grey wool."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = rgb @ LUMA
    warm = (r - b > 26) & (r > 130) & (lum > 110)
    return cv2.dilate(warm.astype(np.uint8), np.ones((9, 9), np.uint8))


def garment_mask(rgb, top, hem):
    lum = rgb @ LUMA
    sat = rgb.max(2) - rgb.min(2)
    # The knit sweater and the black loafers are both far darker than the wool,
    # and the shade inside a pleat is not: the floor keeps the sleeves out of the
    # silhouette while the holes they leave are filled back in below.
    mask = ((lum < 152) & (sat < 34)).astype(np.uint8)
    mask[:top - 4] = 0
    mask[hem + 3:] = 0
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((11, 11), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    best = 1 + np.argmax(stats[1:, 4])
    mask = (lab == best).astype(np.uint8)
    # A pale piping line on the band and the specular edge of a fold punch holes
    # through a colour test; they are cloth, not backdrop. Only the outside is
    # outside, so everything enclosed is filled back in.
    flood = mask.copy()
    cv2.floodFill(flood, np.zeros((mask.shape[0] + 2, mask.shape[1] + 2), np.uint8), (0, 0), 1)
    holes = ((flood == 0) & (mask == 0)).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(holes, 8)
    for i in range(1, n):
        if stats[i, 4] < 600:
            continue
        mask[lab == i] = 1
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    mask[:top] = 0
    mask[hem:] = 0
    return mask


def row_edges(mask, backdrop):
    """Per-row left/right silhouette and the slit of backdrop between the legs.

    A dark fold inside the cloth also punches through a colour test, so the gap
    cannot be read as "the first hole in the row": it is the widest run of
    actual studio backdrop that the garment closes around.
    """
    h, w = mask.shape
    left = np.full(h, np.nan)
    right = np.full(h, np.nan)
    gap_l = np.full(h, np.nan)
    gap_r = np.full(h, np.nan)
    for y in range(h):
        xs = np.where(mask[y])[0]
        if len(xs) == 0:
            continue
        left[y] = xs[0]
        right[y] = xs[-1]
        run = np.zeros(w, np.int32)
        run[backdrop[y]] = 1
        best = 0
        start = None
        for x in range(int(xs[0]) + 1, int(xs[-1])):
            if run[x]:
                if start is None:
                    start = x
                best = max(best, x - start + 1)
            else:
                if start is not None and x - start >= 6:
                    gap_l[y] = start - 1
                    gap_r[y] = x
                start = None
    return left, right, gap_l, gap_r


def fill_gaps(a):
    a = a.copy()
    idx = np.arange(len(a))
    good = np.isfinite(a)
    if good.sum() < 2:
        return np.full_like(a, (a.shape[0] and (a[~good].mean() if (~good).any() else 0)) or 0)
    a[~good] = np.interp(idx[~good], idx[good], a[good])
    return a


def smooth(a, k=9):
    pad = k // 2
    p = np.pad(a, pad, mode='edge')
    ker = np.ones(k) / k
    return np.convolve(p, ker, mode='valid')


def main():
    for tag, cfg in FRAMES.items():
        img = np.asarray(Image.open(PHOTOS / cfg['file']).convert('RGB')).astype(np.float32)
        top, hem = int(cfg['top']), int(cfg['hem'])
        mask = garment_mask(img, top, hem)
        lum = img @ LUMA
        backdrop = (lum > 176)
        backdrop[:top] = False
        backdrop[hem:] = False
        # The knit sleeve hangs down the outside of the right hip and joins the
        # garment's own dark edge, so the silhouette is capped there by hand.
        for y0, y1, xmax in cfg.get('cap', []):
            mask[y0:y1, xmax:] = 0
        left, right, gl, gr = row_edges(mask, backdrop)
        filled = img.copy()
        # Where the hand hangs against the hip it eats a bite out of the right
        # silhouette. The edge is carried straight across those rows and the
        # cloth that should be behind the fingers is mirrored from the other
        # leg's own edge, which is the same fold seen from the other side.
        box = cfg.get('hand')
        if box:
            x0, y0, x1, y1 = box
            above, below = right[y0 - 9], right[y1 + 9]
            for y in range(y0 - 7, y1 + 8):
                t = (y - (y0 - 7)) / float(y1 + 7 - (y0 - 7))
                target = above + (below - above) * t
                start = right[y]
                if not np.isfinite(start) or target <= start:
                    continue
                for x in range(int(start) + 1, int(target) + 1):
                    if x < 0 or x >= img.shape[1]:
                        continue
                    mx = int(round(left[y] + target - x))
                    filled[y, x] = img[y, min(max(mx, 0), img.shape[1] - 1)]
                    mask[y, x] = 1
                right[y] = target
        # The knit sleeve hangs over the outside of the right hip from the waist
        # down; its own edge is the same dark grey as the wool, so it is replaced
        # by the other side's cloth rather than cut off and left as a notch.
        arm = cfg.get('arm')
        if arm:
            ay0, ay1, ax = arm
            feather = 26
            for y in range(ay0, min(ay1, hem)):
                if not np.isfinite(left[y]) or not np.isfinite(right[y]):
                    continue
                for x in range(ax - feather, int(right[y]) + 1):
                    xm = int(round(left[y] + right[y] - x))
                    if not 0 <= xm < img.shape[1]:
                        continue
                    w = min(1.0, max(0.0, (x - (ax - feather)) / feather))
                    w = w * w * (3 - 2 * w)
                    filled[y, x] = img[y, x] * (1 - w) + img[y, xm] * w
        # The model's fingers rest on the outside of the right leg. Sampling the
        # row's own cloth from the other side of the centre keeps the wool's
        # grain and the fold's shading; an inpaint from the backdrop would carry
        # a pale brush stroke into the hip.
        skin = skin_mask(img)
        for y in range(top, hem):
            if not np.isfinite(left[y]) or not np.isfinite(right[y]):
                continue
            xs = np.where(skin[y, int(left[y]):int(right[y]) + 1] > 0)[0]
            if not len(xs):
                continue
            xs = xs + int(left[y])
            mirror = np.clip(left[y] + right[y] - xs, 0, img.shape[1] - 1).astype(np.int32)
            filled[y, xs] = img[y, mirror]
        widths = right - left
        print(tag, 'top', top, 'hem', hem, 'width', np.nanmax(widths[top:hem]),
              'hand px', int((skin[top:hem] * mask[top:hem]).sum() / 255))

        L = smooth(fill_gaps(left), 7)
        R = smooth(fill_gaps(right), 7)
        # Only the rows with a real slit between the legs carry gap edges; above
        # the fork and where the wide legs overlap, the strip runs to the middle.
        wide = np.array([np.isfinite(gl[y]) and np.isfinite(gr[y]) and (gr[y] - gl[y]) > 6
                         for y in range(len(gl))])
        wide[:top] = False
        wide[hem:] = False
        if cfg['crotch'] is not None:
            crotch = int(cfg['crotch'])
        else:
            rows = np.where(wide)[0]
            crotch = int(rows.min()) if len(rows) else int(top + .55 * (hem - top))
        mid = (L + R) * .5
        # Where the wide legs overlap there is no slit to measure, and filling
        # those rows with the centre line would step the inner strip between two
        # different widths every few centimetres. The measured edges are carried
        # across the unmeasured rows instead, so the inner face of the leg is one
        # continuous piece of cloth.
        GL = np.where(wide, gl, np.nan)
        GR = np.where(wide, gr, np.nan)
        GL = smooth(fill_gaps(GL), 9)
        GR = smooth(fill_gaps(GR), 9)
        GR = np.maximum(GR, GL + 4)
        print(' crotch row', crotch, 'gap rows', int(wide.sum()))

        alpha = (mask * 255).astype(np.uint8)
        Image.fromarray(np.dstack([filled.astype(np.uint8), alpha]), 'RGBA').save(OUT / f'{tag}-cut.png')
        Image.fromarray(mask * 255).save(OUT / f'{tag}-mask.png')
        np.savez(OUT / f'{tag}-edges.npz', left=L, right=R, gap_left=GL, gap_right=GR,
                 mask=mask, top=top, hem=hem, crotch=crotch, width=widths,
                 mid=mid)
        print(' saved', tag)


main()
