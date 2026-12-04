#!/usr/bin/env python3
"""Bake one leg of the slacks as cloth: the weave, the tone, the seams.

The shop photographs this pair on a model, and baking those pixels into the
garment carried the studio's light along with them: the pleats came out as
painted bands of shadow, the rows where the unwrap changes at the crotch became
a hard seam across the thighs, and the sweater's knit sat on the hip and on the
seat. What is baked here is only what belongs to the cloth -- a flat medium grey,
its twill, the waistband, the seams, the pressed crease and the welt pockets --
and the renderer's own light falls on the tucks, the drape and the welt lips
that the pattern now cuts into the mesh itself.

Atlas layout is the angle the pattern writes, u = angle / 2pi:

    0.00-0.25  front, centre front -> outseam
    0.25-0.50  back,  outseam      -> centre back
    0.50-0.75  back,  centre back  -> inseam
    0.75-1.00  front, inseam       -> centre front

Rows run from the top of the band (row 0) to the hem. The runtime remaps v to
[.0105, .9895] when it wears the file, so everything here is placed with that
remap applied; then a feature drawn at a given angle and drop lands exactly on
the mesh the pattern builds at that angle and drop.
"""
import json, pathlib
import numpy as np
import cv2
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / '.devtest' / 'photo-slacks'
PHOTO = pathlib.Path('/workspace/downloads/musinsa-5746364')
SIZE = 2048
STRIP = SIZE // 4
TAU = 2 * np.pi

data = np.load(OUT / 'pieces.npz')
land = json.loads(data['landmarks'][0])
CL = float(land['cutLength'])
BAND = float(land['bandH'])
FORK = float(land['forkDrop'])

# v is remapped by applyPhotoAsset before the texture is read.
V0, V1 = .0105, .9895

rows = np.arange(SIZE, dtype=np.float64)
DROP = (rows / SIZE - V0) / (V1 - V0) * CL          # drop below the band per row
COLDROP = (np.arange(SIZE) + .5) / SIZE * (V1 - V0) + V0


def row_of(d):
    return (V0 + (V1 - V0) * d / CL) * SIZE


def col_of(a):
    return (a / TAU % 1.0) * SIZE


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- the weave
# The close-up of the fly is the sharpest picture of the cloth the listing has:
# a fine diagonal twill in a heathered grey. Its high frequencies become the
# surface grain, at the atlas's own resolution, so the weave stays the size it
# is on the real trousers instead of being stretched along the leg.
src = np.asarray(Image.open(PHOTO / 'detail_5746364_17701045691209_big.jpg').convert('RGB'))
crop = src[720:1180, 90:470]                       # flat panel, clear of the fly
PX_PER_CM_SRC = 46.0
PX_PER_CM_ATLAS = SIZE / (TAU * .17) / 100          # ~19 px/cm around the hip
scale = PX_PER_CM_ATLAS / PX_PER_CM_SRC
lum = (crop @ np.array([.213, .715, .072], np.float32))
small = cv2.resize(lum, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
grain = small - cv2.GaussianBlur(small, (0, 0), 1.1)
grain = grain / (grain.std() + 1e-6)


def tiled(field, seed):
    rng = np.random.default_rng(seed)
    th, tw = field.shape
    out = np.zeros((SIZE, SIZE), np.float32)
    for y in range(0, SIZE, th):
        for x in range(0, SIZE, tw):
            blk = field
            k = int(rng.integers(0, 4))
            if k & 1:
                blk = blk[:, ::-1]
            if k & 2:
                blk = blk[::-1]
            h, w = min(th, SIZE - y), min(tw, SIZE - x)
            out[y:y + h, x:x + w] = blk[:h, :w]
    return out


def cloth_base():
    """The fabric's own colour: the median of the close-up, hue kept."""
    px = crop.reshape(-1, 3).astype(np.float32)
    keep = px[(px @ np.array([.213, .715, .072], np.float32)) > 30]
    return np.median(keep, axis=0)


# --------------------------------------------------------------- splatting
def splat(buf, r, c, amp, sigma):
    reach = int(np.ceil(sigma * 3))
    rr = np.arange(int(r) - reach, int(r) + reach + 1)
    cc = np.arange(int(round(c)) - reach, int(round(c)) + reach + 1)
    rr = rr[(rr >= 0) & (rr < SIZE)]
    if not len(rr):
        return
    w = np.exp(-((rr[:, None] - r) ** 2 + (cc[None, :] - c) ** 2) / (2 * sigma * sigma))
    buf[np.ix_(rr, cc % SIZE)] += amp * w


def stroke(shade, height, samples, colour=0.0, lift=0.0, sigma=1.2):
    for i, (d, a) in enumerate(samples):
        t = i / max(1, len(samples) - 1)
        ca = colour(t) if callable(colour) else colour
        ha = lift(t) if callable(lift) else lift
        r = row_of(d)
        c = col_of(a)
        if ca:
            splat(shade, r, c, ca, sigma)
        if ha:
            splat(height, r, c, ha, sigma)


def line_d(d0, d1, angle, n=900):
    return [(d, angle(d) if callable(angle) else angle)
            for d in np.linspace(d0, d1, n)]


def line_a(a0, a1, drop, n=420):
    return [(drop(a) if callable(drop) else drop, a)
            for a in np.linspace(a0, a1, n)]


# --------------------------------------------------------- the pattern's own
# Geometry constants, kept in step with measured-pants.mjs.
def tuck_axis(d):
    return .232 + .240 * smooth(.012, .330, d)


def tuck_half(d):
    return .196 - .086 * smooth(.045, .325, d)


# --------------------------------------------------------------- the canvas
def cloth(seed):
    base = cloth_base()
    g = tiled(grain, seed)
    # A little heathering at a coarser scale, and nothing else: no light
    # gradient, no shadow of a pleat, no sleeve.
    rng = np.random.default_rng(seed + 77)
    coarse = cv2.GaussianBlur(rng.normal(0, 1, (SIZE // 8, SIZE // 8)).astype(np.float32), (0, 0), 6)
    coarse = cv2.resize(coarse, (SIZE, SIZE), interpolation=cv2.INTER_CUBIC)
    coarse /= max(coarse.std(), 1e-6)
    tint = 1 + .075 * g + .012 * coarse
    colour = base[None, None, :] * tint[:, :, None]
    shade = np.ones((SIZE, SIZE), np.float32)
    height = (g * .000045).astype(np.float32)

    # ---- waistband: a doubled band of the same cloth, pressed flat
    band_rows = row_of(BAND)
    m = rows < band_rows
    shade[m] *= .975
    # the folded top edge, then the seam that closes the band at its foot
    stroke(shade, height, line_d(0, .0035, 0, 60), colour=-.10, lift=.00012, sigma=1.0)
    for a in np.linspace(0, TAU, 40, endpoint=False):
        pass
    band_foot = [(BAND - .0035, a) for a in np.linspace(0, TAU, 1400)]
    stroke(shade, height, band_foot, colour=-.085, lift=-.00028, sigma=1.1)
    band_stitch = [(BAND - .0062, a) for a in np.linspace(0, TAU, 1400)]
    stroke(shade, height, band_stitch, colour=.075, lift=.00010, sigma=1.0)
    # belt loops, the six stations the pattern hangs them on
    for a0 in (.30, 1.06, 2.62, 3.66, 5.22, 5.98):
        da = .008 / .16
        for edge in (-1, 1):
            stroke(shade, height, line_d(.0022, BAND - .0022, a0 + edge * da, 40),
                   colour=.045, lift=.00022, sigma=1.0)
        stroke(shade, height, line_d(.0022, BAND - .0022, a0, 40),
               colour=-.02, lift=.00034, sigma=1.6)

    # ---- the pressed crease: one sharp line down the front of each leg
    crease = line_d(.212, CL - .020, lambda d: .045 + .055 * smooth(.20, CL, d), 1200)
    stroke(shade, height, crease, colour=.075, lift=.00052, sigma=1.5)
    stroke(shade, height, [(d, a - .030) for d, a in crease],
           colour=-.055, lift=-.00026, sigma=1.3)

    # ---- seams. The outseam and the inseam run the whole length; the centre
    # front and the centre back only exist above the crotch, because below it
    # the same atlas column is the front and back of a single leg.
    for a, strength in ((np.pi / 2, 1.0), (3 * np.pi / 2, 1.0)):
        stroke(shade, height, line_d(.004, CL - .004, a, 1400),
               colour=-.075 * strength, lift=-.00030 * strength, sigma=1.1)
        for off in (-.035, .035):
            stroke(shade, height, line_d(BAND + .002, CL - .006, a + off, 1400),
                   colour=.070 * strength, lift=.00004, sigma=.9)
    stroke(shade, height, line_d(.002, FORK - .010, .004, 500),
           colour=lambda t: -.075 * (1 - t) ** 2, lift=lambda t: -.00030 * (1 - t) ** 2, sigma=1.2)
    stroke(shade, height, line_d(.002, FORK - .020, np.pi - .006, 500),
           colour=lambda t: -.080 * (1 - t) ** 2, lift=lambda t: -.00030 * (1 - t) ** 2, sigma=1.2)

    # ---- the tuck's own crease, a soft shadow inside the fold the mesh makes
    tuck = line_d(.010, .330, lambda d: tuck_axis(d) + .30 * tuck_half(d), 260)
    stroke(shade, height, tuck,
           colour=lambda t: -.085 * float(smooth(0, .10, t)) * (1 - float(smooth(.55, 1, t))),
           lift=lambda t: -.00022 * float(smooth(0, .10, t)), sigma=1.7)

    # ---- back welt pockets, in the cloth's own tone: two lips, the dark line
    # of the opening under each, and the small button at the centre-back end.
    a_out, a_in = 1.98, 2.80
    for d0 in (.112, .129):
        lip = line_a(a_out, a_in, lambda a, d0=d0: d0 + .013 * (a - a_out) / (a_in - a_out), 300)
        stroke(shade, height, lip, colour=.050, lift=.00012, sigma=1.6)
        edge = [(d + .0026, a) for d, a in lip]
        stroke(shade, height, edge, colour=-.12, lift=-.00014, sigma=1.4)
    slit = line_a(a_out, a_in, lambda a: .1205 + .013 * (a - a_out) / (a_in - a_out), 300)
    stroke(shade, height, slit, colour=-.18, lift=-.00024, sigma=1.2)
    for a in np.linspace(a_out + .01, a_in - .01, 60):
        splat(shade, row_of(.126), col_of(a), -.010, 2.6)
    splat(shade, row_of(.120), col_of(2.045), -.12, 2.4)

    colour = colour * shade[:, :, None]
    return np.clip(colour, 0, 255), height


def normal_from(height):
    dym = CL / ((V1 - V0) * SIZE)          # metres per row
    dxm = TAU * .16 / SIZE                 # metres per column at the hip
    gy, gx = np.gradient(height)
    nx = -gx / dxm
    ny = gy / dym
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.dstack([nx / ln, ny / ln, nz / ln])


def roughness_from(colour, height):
    lum = colour @ np.array([.213, .715, .072], np.float32) / 255.0
    base = cv2.GaussianBlur(lum, (0, 0), 22)
    r = .935 - .05 * (lum - base) - .02 * (base - .22) + 0.06 * (height > .0002)
    return np.clip(r, .72, .99)


if __name__ == '__main__':
    for side, tag, seed in ((1, 'left', 3), (-1, 'right', 11)):
        colour, height = cloth(seed)
        Image.fromarray(colour.astype(np.uint8)).save(OUT / f'atlas-{tag}.png')
        nrm = normal_from(height)
        Image.fromarray(((nrm * .5 + .5) * 255).astype(np.uint8)).save(OUT / f'normal-{tag}.png')
        Image.fromarray((roughness_from(colour, height) * 255).astype(np.uint8)).save(OUT / f'rough-{tag}.png')
        print(tag, 'mean', colour.reshape(-1, 3).mean(0).round(1),
              'contrast', colour.std().round(2))
