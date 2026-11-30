#!/usr/bin/env python3
"""Bake the adidas hoodie's product photographs into the pattern's own UV space.

Each surface is unwrapped by its *arc length*, not its angle: a flat lay is the
cloth pressed flat, so a point's distance across the photograph is the distance
along the garment's surface from the centre seam. Rows are laid at the same
metres-per-pixel as the photograph, calibrated from the garment's own centre
length (62 cm) and from the sleeve seam to the cuff (58 cm).

The photographs are studio-lit, so the same black cotton is several shades
lighter across the chest than at the hem and carries a broad sheen down the
upper body. Baked in as-is and multiplied by the scene's own lights, that
product-light gradient reads as a grey two-tone on a garment that is one flat
black. `flatten` divides out the low-frequency illumination of the cloth — the
knit, the seams and the stitches are high frequency and stay — so every panel
bakes to one albedo. That is what the cloth is: the shading belongs to the
three.js light, not to the texture.

What an 8.55 px/cm photograph cannot give is rebuilt at the atlas's own
resolution: the cotton's grain (a fibre field, in albedo, normal and roughness),
the rib of the hem and cuffs (a fixed pitch in centimetres, drawn where the
pattern sews the rib on), the chest badge (the mark's own outline, rasterised —
the photograph's 29 px badge bakes to a smudge), and the silver coil.

The cream sleeve stripes are not read from the photograph row by row. A flat
lay's sleeve is angled, its silhouette wanders between the stripes and the
backdrop, and sampling it row by row pinches and ripples the three bands. Their
geometry is constant instead — parallel tapes a fixed distance from the outer
fold — so they are painted at arc positions taken from the pattern's own
circumference, which is also what the UVs are measured in.

Outputs, all in `.devtest/photo-hoodie/`:

    body.png     front + back of the torso, hem rib included
    sleeve.png   front + back of one sleeve, cuff rib included
    hood.png     the worn-down hood: the bag and its centre seam
    zip.png      the silver two-way zip, teeth and tape
    normal-*.png roughness-*.png   relief derived from each baked image
"""
import json, pathlib
import numpy as np
import cv2
from PIL import Image
import trefoil

ROOT = pathlib.Path(__file__).resolve().parents[2]
WORK = ROOT / '.devtest' / 'photo-hoodie'
WORK.mkdir(parents=True, exist_ok=True)
PHOTOS = pathlib.Path('/workspace/attachments/2026-11-22')
FRONT = PHOTOS / 'IMG_2545-363d9fa92def43b28111830a36344a96.jpg'
BACK = PHOTOS / 'IMG_2546-deb9d8427f7e492ab28319b4e8acfa09.jpg'
ZIP = PHOTOS / 'IMG_2550-429c3a44f123482ab740cf92e71f0d05.jpg'

# Calibration of the two flat lays. Both screenshots frame the garment
# identically, which their silhouettes confirm row for row.
CX = 470.0          # centre front / centre back: the zip line and hood seam
TOP = 797.0         # the neck/shoulder apex the 62 cm centre length starts at
PXPCM = 8.55        # pixels per centimetre

BODY_TOP = 1.506    # apex in the pattern's metres
BODY_LEN = 0.62
SLEEVE_END = -0.6034

# The sleeve band in the photographs, row by row: the shoulder seam and the
# cuff opening sit on the same rows in both flat lays.
SLEEVE_ROWS = (822.0, 1286.0)

BODY_SIZE = 2048
SLEEVE_SIZE = (1024, 2048)     # u around the sleeve, v down its length
HOOD_SIZE = 1024

# The three cream tapes, from the closeup and the flat lay: each is 0.95 cm
# wide, the first sits 1.3 cm in from the outer fold, and the pitch is 1.9 cm.
STRIPES = tuple(1.3 + 1.9 * i for i in range(3))
STRIPE_W = 0.95
STRIPE_STOP = .90      # the tape ends where the ribbed cuff is sewn on
LUM = np.array([.213, .715, .072], np.float32)

# The cloth's baked albedo. The photograph holds the black at 22/255, where the
# knit and the seams are only a few levels apart and disappear once the scene's
# light multiplies them; lifted here to a charcoal that still reads black but
# carries its own structure.
CLOTH_TONE = np.array([24.0, 23.5, 27.0], np.float32)
CLOTH_GAIN = 2.0
RIB_PITCH = .355       # cm: a 2x2 cotton rib
RIB_SHADE = .22        # how much the ribs darken the albedo
RIB_START = .918       # the waistband is sewn on over the last 5 cm of the body
CUFF_START = .895

# The chest badge, measured on the front flat lay: 29 x 20 px of cream, its
# centre 80 px right of the centre seam and 139 px below the neck.
BADGE = (550.0, 936.0, 29.0, 20.0)


def load(path):
    return np.asarray(Image.open(path).convert('RGB')).astype(np.float32)


def luma(img):
    return img @ LUM


def blur(img, sigma):
    return cv2.GaussianBlur(img, (0, 0), sigma)


def backdrop(img):
    """The shop's light backdrop, as the pixels of light grey that lie outside
    the row's dark cloth. It is the same tone as the cream tapes, so it has to
    be told apart by where it is, not only by how bright it is."""
    l = luma(img)
    light = l > 190
    cloth = l < 190
    inside = np.zeros_like(light)
    for y in range(l.shape[0]):
        xs = np.where(cloth[y])[0]
        xs = xs[(xs > 30) & (xs < l.shape[1] - 30)]
        if len(xs) < 6:
            continue
        inside[y, xs.min():xs.max() + 1] = True
    inside = cv2.morphologyEx(inside.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)) > 0
    return light & ~inside


def cloth_tone(img, region=None):
    """The albedo of the garment's black cotton: the median of its dark pixels."""
    l = luma(img)
    mask = (l > 6) & (l < 55)
    if region is not None:
        mask &= region
    pixels = img[mask]
    if not len(pixels):
        return np.array([22, 21, 26], np.float32)
    return np.median(pixels, axis=0).astype(np.float32)


def flatten(img, sigma=64.0, low=0.72, high=1.55):
    """Divide out the studio's illumination, keeping the cloth's own detail."""
    l = luma(img)
    cloth = (l < 60).astype(np.float32)
    den = blur(cloth, sigma)
    if float(den.max()) < .2:
        return img.copy()
    field = blur(l * cloth, sigma) / np.maximum(den, 1e-4)
    tone = float(np.median(field[cloth > .5])) if cloth.any() else float(l.mean())
    gain = np.clip(tone / np.maximum(field, 1e-3), low, high)
    return np.clip(img * gain[..., None], 0, 255)


def clean_tag(img, tone):
    """Paint out the shop's white hang tag at the neck with the cloth's tone."""
    out = img.copy()
    l = luma(out)
    sat = out.max(2) - out.min(2)
    bright = ((l > 120) & (sat < 60)).astype(np.uint8)
    bright[backdrop(out)] = 0
    zone = np.zeros_like(bright)
    zone[600:900, int(CX) - 90:int(CX) + 90] = 1
    bright &= zone
    if not bright.any():
        return out
    n, lab, stats, _ = cv2.connectedComponentsWithStats(bright, 8)
    holes = np.zeros_like(bright)
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 40:
            continue
        holes[max(0, y - 3):y + h + 3, max(0, x - 3):x + w + 3] = 1
    holes = cv2.dilate(holes, np.ones((5, 5), np.uint8))
    out[holes > 0] = tone
    return out


def stripe_mask_like(img):
    """The cream sleeve tapes, as one mask."""
    l = luma(img)
    sat = img.max(2) - img.min(2)
    bright = ((l > 100) & (l < 225) & (sat < 75)).astype(np.uint8)
    bright[backdrop(img)] = 0
    bright[:620] = 0
    bright[1500:] = 0
    n, lab, stats, _ = cv2.connectedComponentsWithStats(bright, 8)
    mask = np.zeros_like(bright)
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 400 or not (40 < h < 720) or not (10 < w < 340):
            continue
        if abs(x + w / 2 - CX) < 150:
            continue
        if float(luma(img)[lab == i].mean()) > 221:
            continue
        mask[lab == i] = 1
    return cv2.dilate(mask, np.ones((5, 5), np.uint8)) > 0


def without_stripes(img, tone):
    mask = stripe_mask_like(img).astype(np.uint8)
    if not mask.any():
        return img.copy()
    out = cv2.inpaint(img.astype(np.uint8), mask, 5, cv2.INPAINT_TELEA).astype(np.float32)
    near = cv2.dilate(mask, np.ones((11, 11), np.uint8)) > 0
    out[near & (luma(out) > luma(tone) * 1.8)] = tone
    return cv2.GaussianBlur(out, (3, 3), 0)


def without_zip(img, tone):
    out = img.copy()
    l = luma(out)
    band = np.zeros(l.shape, bool)
    band[620:1560, int(CX) - 10:int(CX) + 11] = True
    out[band & (l > 45)] = tone
    return out


def silhouette(img):
    """Left and right edge of the garment on every row, cream tapes included."""
    l = luma(img)
    cloth = l < 220
    left = np.full(l.shape[0], np.nan, np.float32)
    right = np.full(l.shape[0], np.nan, np.float32)
    for y in range(l.shape[0]):
        xs = np.where(cloth[y])[0]
        xs = xs[(xs > 30) & (xs < l.shape[1] - 30)]
        if len(xs) < 6:
            continue
        left[y] = xs.min(); right[y] = xs.max()
    idx = np.arange(len(left)); good = np.isfinite(left)
    left[~good] = np.interp(idx[~good], idx[good], left[good])
    right[~good] = np.interp(idx[~good], idx[good], right[good])
    return left, right


def bilinear(img, xs, ys):
    h, w = img.shape[:2]
    xs = np.clip(xs, 0, w - 1.001)
    ys = np.clip(ys, 0, h - 1.001)
    x0 = np.floor(xs).astype(np.int32); y0 = np.floor(ys).astype(np.int32)
    fx = (xs - x0)[..., None]; fy = (ys - y0)[..., None]
    a = img[y0, x0]; b = img[y0, x0 + 1]; c = img[y0 + 1, x0]; d = img[y0 + 1, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def soften_blocks(img, sigma=1.5):
    """Take out the shop screenshot's own JPEG blocks.

    The flat lay is a 942-pixel screenshot, and the atlas is laid over it at
    nearly four atlas pixels per photograph pixel: the screenshot's 8x8 blocks
    survive as a faint checkerboard over the flat black, which the lift doubles.
    A blur this small (a tenth of a millimetre on the garment) removes them and
    leaves the seams, which are far stronger.
    """
    return cv2.GaussianBlur(img, (0, 0), sigma)


def kill_specks(img, limit=70.0, keep=None):
    """Paint over the backdrop that the sampler dragged onto the cloth.

    The flat lay's garment is a rounded silhouette on a light backdrop, and the
    atlas maps a rectangle of it: at the rounded corners of the hem, and beside
    any fold wider than the mapping allows, a few pixels of that backdrop land on
    the cloth. Against one flat black they are a row of white specks at the hem
    on both panels, which the scene's light makes brighter still. They are
    filled from their own neighbourhood; nothing the photograph actually shows
    is this bright outside the chest badge.
    """
    l = luma(img)
    bad = (l > limit).astype(np.uint8)
    if keep is not None:
        bad[keep] = 0
    if not bad.any():
        return img
    bad = cv2.dilate(bad, np.ones((3, 3), np.uint8))
    out = cv2.inpaint(np.clip(img, 0, 255).astype(np.uint8), bad, 3, cv2.INPAINT_TELEA)
    return cv2.GaussianBlur(out.astype(np.float32), (3, 3), 0)


def rolling_median(values, window):
    """Median of each value's own window, so a one-row spike cannot survive."""
    half = window // 2
    padded = np.pad(values, half, mode='edge')
    frames = np.lib.stride_tricks.sliding_window_view(padded, window)
    return np.median(frames, axis=1).astype(np.float32)


def body_edge(img, holes=()):
    """How far the torso itself reaches from the centre, row by row.

    A single highlight — the cream tape, the rib's own sheen, the chest badge,
    a fold catching the studio light — used to be read as the edge for one row,
    and the whole atlas then stepped sideways at that height: a hard horizontal
    seam across the front and the back. The profile of a garment is smooth, so
    the raw reading is taken through a median window (which drops those one-row
    spikes) and then a wide blur, and no row can jump away from its neighbours.
    `holes` marks bright things that are on the garment (the badge), not the
    edge of it.
    """
    l = luma(img)
    bright = l > 150
    for x, y, w, h in holes:
        bright[max(0, int(y - 2 * h)):int(y + 2 * h), int(x - w):int(x + w)] = False
    h, w = bright.shape
    edge = np.zeros(h, np.float32)
    cx = int(round(CX))
    inner = 70          # the zip line itself is bright; start past it
    for y in range(h):
        row = bright[y]
        x = cx + inner
        while x < w - 1 and not row[x]:
            x += 1
        right = x - cx
        x = cx - inner
        while x > 0 and not row[x]:
            x -= 1
        left = cx - x
        edge[y] = max(0, min(left, right) - 8)
    edge = rolling_median(edge, 31)
    return cv2.GaussianBlur(edge.reshape(-1, 1), (0, 0), 8).ravel()


pieces = np.load(WORK / 'pieces.npz')
meta = [json.loads(s) for s in pieces['meta']]


def piece(name, frame='torso', nth=0):
    seen = 0
    for i, m in enumerate(meta):
        if m['name'] == name and m['frame'] == frame:
            if seen == nth:
                return pieces[f'p{i}_pos'].reshape(-1, 3)
            seen += 1
    raise KeyError(name)


def ring_perimeter(ring):
    return float(np.linalg.norm(np.diff(ring, axis=0), axis=1).sum() + np.linalg.norm(ring[0] - ring[-1]))


def perimeters(name, rows, frame='torso', nth=0, cols=34):
    """Perimeter of the section at each of `rows` evenly spaced heights."""
    pos = piece(name, frame, nth)
    panel_rows = len(pos) // (cols + 1) - 1
    rings = pos.reshape(panel_rows + 1, cols + 1, 3)
    out = []
    for r in range(rows):
        t = r / max(1, rows - 1) * panel_rows
        i = min(panel_rows - 1, int(t)); f = t - i
        ring = rings[i] * (1 - f) + rings[i + 1] * f
        ring[-1] = ring[0]
        out.append(ring_perimeter(ring))
    return np.array(out)


# --------------------------------------------------------------------------
# The cotton's own grain
# --------------------------------------------------------------------------
def fibre_field(shape, seed=7, scales=((3.2, .40), (1.6, .35), (.9, .25))):
    """Isotropic fuzz and nap, centred on zero, unit spread."""
    h, w = shape
    rng = np.random.default_rng(seed)
    field = np.zeros((h, w), np.float32)
    for scale, weight in scales:
        n = rng.standard_normal((h, w)).astype(np.float32)
        field += cv2.GaussianBlur(n, (0, 0), scale) * weight * 5.0
    field = (field - field.mean()) / (field.std() + 1e-6)
    return np.tanh(field * .55) * .8


# --------------------------------------------------------------------------
# The rib: a fixed pitch in centimetres
# --------------------------------------------------------------------------
def rib_relief(arc_cm, pitch=RIB_PITCH):
    """Height of a 2x2 rib across its width, -1..1, and the boundary of it."""
    t = (arc_cm / pitch) % 1.0
    return np.tanh(np.cos((t - .5) * 2 * np.pi) * 1.7)


def cloth_with_rib(image, arc_cm, zone, strength=1.0):
    """Darken the valleys between two ribs and shade each rib's round crown."""
    r = rib_relief(arc_cm) * np.clip(zone, 0, 1)
    shade = 1.0 - RIB_SHADE * strength * (.5 - .5 * r)
    return np.clip(image * shade[..., None], 0, 255), r


# --------------------------------------------------------------------------
# Relief
# --------------------------------------------------------------------------
def surface_normal(image, height, strength=.55):
    """A normal map from the photograph's own creases plus a drawn height."""
    l = luma(image)
    fine = l - blur(l, 3.0)
    fine = blur(fine, .8)
    gy, gx = np.gradient(fine)
    gnorm = max(float(np.percentile(np.hypot(gx, gy), 90)), 1e-6)
    nx = -gx * (strength * 2.2 / gnorm)
    ny = gy * (strength * 2.2 / gnorm)
    if height is not None:
        hy, hx = np.gradient(height.astype(np.float32))
        nx = nx - hx * 2.4
        ny = ny - hy * 2.4
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.dstack([nx / ln, ny / ln, nz / ln])


def roughness_map(image, extra=None, base=.93):
    l = luma(image)
    fine = l - blur(l, 18)
    r = base - .03 * (fine / 20.0)
    if extra is not None:
        r = r + extra
    return np.clip(r, .80, .99)


def lift_black(img, pivot):
    """Move the flattened black up to CLOTH_TONE, keeping its own contrast."""
    return np.clip(CLOTH_TONE + (img - pivot) * CLOTH_GAIN, 0, 255)


def highpass(img, sigma=2.2):
    return img - blur(img, sigma)


# --------------------------------------------------------------------------
# Baking
# --------------------------------------------------------------------------
def bake_body(front, back, front_edge, back_edge, front_detail, back_detail):
    """u 0 = centre front, 0.25 = right side, 0.5 = centre back, 0.75 = left.

    The two photographs meet at the side seams, which is where the flat lay
    stops showing the body: the front's right edge and the back's left edge are
    the same seam, because the back lay is flipped over.
    """
    n = BODY_SIZE
    us = (np.arange(n) + .5) / n
    vs = np.arange(n) / (n - 1)
    ys = TOP + vs * BODY_LEN * 100 * PXPCM
    dist_front = np.where(us < .25, us, us - 1.0) * 4.0
    dist_back = (us - .5) * 4.0
    front_side = (us < .25) | (us >= .75)
    rows = np.arange(len(front_edge))

    out = np.zeros((n, n, 3), np.float32)
    det = np.zeros((n, n), np.float32)
    for r in range(n):
        y = np.full(n, ys[r] if ys[r] < len(front_edge) else rows[-1], np.float32)
        xf = CX + dist_front * np.interp(y[0], rows, front_edge)
        xb = CX + dist_back * np.interp(y[0], rows, back_edge)
        out[r, front_side] = bilinear(front, xf[front_side], y[front_side])
        out[r, ~front_side] = bilinear(back, xb[~front_side], y[~front_side])
        det[r, front_side] = bilinear(front_detail, xf[front_side], y[front_side]) @ LUM
        det[r, ~front_side] = bilinear(back_detail, xb[~front_side], y[~front_side]) @ LUM
    # The seams that carry the eye — pocket mouths, the armhole, the shoulder —
    # are in the photograph as soft creases of one or two levels. Boosted here,
    # they survive the lift; left alone they vanish into the flat black.
    out = np.clip(out + det[..., None] * 1.35, 0, 255)
    # Feather the side seams where the two photographs meet.
    soft = 24
    w = np.sin(np.linspace(0, np.pi / 2, soft))[:, None] ** 2
    for boundary in (int(.25 * n), int(.75 * n)):
        a = out[:, boundary - soft:boundary][:, ::-1]
        b = out[:, boundary:boundary + soft]
        blend = a * (1 - w) + b * w
        out[:, boundary - soft:boundary] = blend[:, ::-1]
        out[:, boundary:boundary + soft] = blend
    return out, us, vs


def bake_sleeve(front, back, tone, cream):
    """One sleeve, unwrapped as the flat lay shows it."""
    w, h = SLEEVE_SIZE
    per = perimeters('Sleeve', h, 'arm0', 0, 34)
    cap = int(.07 * h)
    per[:cap] = per[cap]
    # The tapes have to run truly straight: the row-to-row noise in the pattern's
    # own circumference would otherwise ripple them as they descend.
    per = cv2.GaussianBlur(per.reshape(-1, 1), (0, 0), 60).ravel()
    # One circumference for the tapes. The atlas's u is arc length, so a tape a
    # fixed distance from the outer fold sits at a fixed u — but only against
    # the circumference of a section, and the sleeve's own folds change it row
    # by row. Read per row, the three tapes wandered down the arm in a slow
    # wave; held at one circumference, they descend dead straight.
    tape_p = float(np.median(per)) * 100.0
    us = (np.arange(w) + .5) / w
    vs = (np.arange(h) + .5) / h
    left_f, _ = silhouette(front)
    left_b, _ = silhouette(back)
    y0, y1 = SLEEVE_ROWS
    out = np.zeros((h, w, 3), np.float32)
    front_sel = us < .5
    across_front = us * 2.0
    across_back = 1.0 - (us - .5) * 2.0
    for r in range(h):
        y = y0 + vs[r] * (y1 - y0)
        half_px = per[r] / 2 * 100 * PXPCM
        row = int(np.clip(round(y), 0, len(left_f) - 1))
        out[r, front_sel] = bilinear(front, left_f[row] + 3 + across_front[front_sel] * half_px,
                                     np.full(int(front_sel.sum()), y, np.float32))
        out[r, ~front_sel] = bilinear(back, left_b[row] + 3 + across_back[~front_sel] * half_px,
                                      np.full(int((~front_sel).sum()), y, np.float32))
    # The two photographs meet at the inner arm (u = .5); feather the join so
    # the cloth does not carry a hard line down it.
    join = int(.5 * w)
    soft = 18
    taper = np.sin(np.linspace(0, np.pi / 2, soft))[:, None] ** 2
    a = out[:, join - soft:join][:, ::-1]
    b = out[:, join:join + soft]
    blend = a * (1 - taper) + b * taper
    out[:, join - soft:join] = blend[:, ::-1]
    out[:, join:join + soft] = blend
    u = np.arange(w) / w
    shade = np.ones((h, w), np.float32)
    for centre in STRIPES:
        u0 = (centre - STRIPE_W / 2) / tape_p
        u1 = (centre + STRIPE_W / 2) / tape_p
        band = np.clip((u[None, :] - u0) * w, 0, 1) - np.clip((u[None, :] - u1) * w, 0, 1)
        band = np.repeat(band, h, axis=0)
        # Full strength from the very first row: the cloth above the shoulder
        # seam is worn up to the collar, and a fade there was what made the
        # three tapes stop a hand's width below it.
        band *= (vs[:, None] < STRIPE_STOP)
        shade = np.minimum(shade, 1.0 - band)
    # The flat lay's sleeve is polluted where the tapes were lifted out of it
    # (the inpaint drags the backdrop into the edge), so the sleeve is painted:
    # one cloth tone carrying only the photograph's broad folds.
    lift = np.clip(luma(out) / (blur(luma(out), 26.0) + 1e-3), .84, 1.16)
    cloth = CLOTH_TONE[None, None, :] * lift[..., None]
    out = cloth * shade[..., None] + cream * (1.0 - shade[..., None])
    # The near edge of every tape catches the light and the far edge sits in its
    # own shadow, which is what makes three flat stripes read as sewn-on tape.
    rel = np.zeros((h, w), np.float32)
    for centre in STRIPES:
        u0 = (centre - STRIPE_W / 2) / tape_p
        u1 = (centre + STRIPE_W / 2) / tape_p
        mid = (u0 + u1) / 2
        inside = np.repeat(((u[None, :] > u0) & (u[None, :] < u1)).astype(np.float32), h, axis=0) * (vs[:, None] < STRIPE_STOP)
        rel += inside * np.tanh((u[None, :] - mid) * w * .22)
    return out, per, rel


def bake_hood(tone):
    """The worn-down hood: one panel of doubled fleece, its centre seam down."""
    h = w = HOOD_SIZE
    fibre = fibre_field((h, w), seed=11)
    out = np.broadcast_to(tone, (h, w, 3)).astype(np.float32).copy()
    # Double-faced cloth reads a shade deeper than the single layer of the body,
    # and its face is a 12-gauge knit: wales down the fall, courses across it.
    xx, yy = np.meshgrid(np.arange(w), np.arange(h))
    cm = 30.0 / w
    wale = np.cos(2 * np.pi * (xx * cm) / .185)
    course = np.cos(2 * np.pi * ((yy * cm) / .125 + .18 * np.sin(2 * np.pi * (xx * cm) / .185)))
    knit = .6 * wale + .4 * course
    out = np.clip(out * (1 + .055 * fibre + .045 * knit)[..., None] * .90, 0, 255)
    # The felled seam down the middle of the hood: a narrow shadowed band with a
    # stitch row on either side of it.
    x = (np.arange(w) + .5) / w
    cm = x * 30.0                      # the mouth is about 30 cm across
    seam = np.exp(-((cm - 15.0) / .62) ** 2)
    out = np.clip(out * (1 - .18 * seam)[None, :, None], 0, 255)
    stitch = np.exp(-((cm - 15.0 - .52) / .10) ** 2) + np.exp(-((cm - 15.0 + .52) / .10) ** 2)
    out = np.clip(out + (stitch * 14.0)[None, :, None], 0, 255)
    height = .5 * seam + .1 * stitch + .12 * knit + .35 * fibre
    return out, height


def bake_zip():
    """The silver coil: two rows of interlocking teeth, 3.2 mm across."""
    w, h = 256, 1024
    img = np.broadcast_to(np.array([17, 17, 20], np.float32), (h, w, 3)).copy()
    pitch = h / 88.0                    # 88 teeth over the 28 cm the tile covers
    yy, xx = np.mgrid[0:h, 0:w]
    xn = (xx - w / 2) / (w / 2)
    height = np.zeros((h, w), np.float32)
    for k in range(88):
        side = 1 if k % 2 else -1
        cy = k * pitch + pitch * (.25 + .5 * (side > 0))
        dy = np.abs(((yy - cy + pitch / 2) % pitch) - pitch / 2) / (pitch * .30)
        dx = np.abs(xn - side * .40) / .48
        d = np.sqrt(np.maximum(dx, 0) ** 2 + np.maximum(dy, 0) ** 2)
        tooth = np.clip(1 - d, 0, 1) ** .75
        img = img * (1 - tooth[..., None]) + np.array([172, 174, 176], np.float32) * tooth[..., None]
        height = np.maximum(height, tooth)
    return img, height


def paint_shoulder_tapes(body, us, vs, edge_cm, cream, start=.030, stop=.112):
    """The three cream tapes begin on the shoulder, not on the sleeve.

    IMG_2545: each tape starts at the neckline right beside the collar, crosses
    the shoulder and only then runs down the arm. The sleeve's bake cannot carry
    the crossing — that cloth is the body panel — so the same three bands are
    painted here at the arc position the sleeve's own bake uses, a fixed
    distance in from the side seam, and they meet the sleeve's tapes at the
    armhole.
    """
    out = body.copy()
    arc = us[None, :] * 4.0 * edge_cm[:, None]
    right = 4.0 * edge_cm[:, None] - arc          # cm in from the right side seam
    left = arc - 3.0 * edge_cm[:, None]           # cm out from the left one
    dist = np.where(us[None, :] < .25, right, np.where(us[None, :] > .75, left, 9.9))
    cover = np.zeros(dist.shape, np.float32)
    for centre in STRIPES:
        edge = np.clip((STRIPE_W / 2 - np.abs(dist - centre)) / .10, 0, 1)
        cover = np.maximum(cover, edge)
    # The tape stops where the sleeve's seam is sewn, and its own end is a cut
    # edge: a short feather at each end. The top end stops on the shoulder's
    # slope: run up to the atlas's first row and it lands on the neck's own ring,
    # where it reads as a pale patch on the throat.
    cover *= np.clip((stop - vs) / .012, 0, 1)[:, None]
    cover *= np.clip((vs - start) / .022, 0, 1)[:, None]
    if not cover.any():
        return out
    shade = np.clip(.86 + .10 * np.cos(np.clip(dist, 0, 6) * 3.4), .72, 1.0)
    mix = cover[..., None]
    return out * (1 - mix) + (cream[None, None, :] * shade[..., None]) * mix


def badge_placement(us, vs, front_edge):
    """Where the chest badge sits and how big it is, in atlas UV."""
    x, y, w, h = BADGE
    row = np.clip(y, 0, len(front_edge) - 1)
    edge_px = np.interp(row, np.arange(len(front_edge)), front_edge)
    u0 = (x - CX) / (4.0 * edge_px) * 1.0
    v0 = (y - TOP) / (BODY_LEN * 100 * PXPCM)
    du = w / (4.0 * edge_px)
    dv = h / (BODY_LEN * 100 * PXPCM)
    return u0, v0, du, dv


def composite_badge(img, u0, v0, du, dv):
    h, w = img.shape[:2]
    bw = max(3, int(round(du * w)))
    bh = max(3, int(round(dv * h)))
    m = trefoil.mask(bw, bh, sup=6, soft=.8)
    x0 = int(round(u0 * w - bw / 2))
    y0 = int(round(v0 * h - bh / 2))
    xs, ys = max(0, x0), max(0, y0)
    xe, ye = min(w, x0 + bw), min(h, y0 + bh)
    if xe <= xs or ye <= ys:
        return img, None
    sub = m[ys - y0:ye - y0, xs - x0:xe - x0][..., None]
    cream = np.array([236, 233, 222], np.float32)
    img[ys:ye, xs:xe] = img[ys:ye, xs:xe] * (1 - sub) + cream * sub
    height = np.zeros((h, w), np.float32)
    height[ys:ye, xs:xe] = m[ys - y0:ye - y0, xs - x0:xe - x0]
    return img, height


def main():
    front_raw = load(FRONT)
    back_raw = load(BACK)
    tone = cloth_tone(front_raw)
    print('cloth tone', tone.round(1))

    cream = np.percentile(front_raw[stripe_mask_like(front_raw)], 72, axis=0)
    front_tag = clean_tag(front_raw, tone)
    back_tag = clean_tag(back_raw, tone)
    fp = flatten(without_zip(without_stripes(front_tag, tone), tone))
    bp = flatten(without_stripes(back_tag, tone))
    # One pivot for both lays: the front and the back are the same black and
    # have to lift by the same amount or the side seams show as a step. The
    # pivot is the cloth itself — the screenshot's black bars and the shop's
    # backdrop are not part of the garment and must not set its tone.
    cloth = (luma(fp) > 6) & (luma(fp) < 60)
    pivot = np.median(fp[cloth], axis=0)
    front_plain = lift_black(fp, pivot)
    back_plain = lift_black(bp, pivot)
    print('pivot', pivot.round(1))
    cream = np.clip(cream * .90 + 16, 0, 255).astype(np.float32)
    print('cream', cream.round(1))

    fe, be = body_edge(front_raw, holes=[BADGE]), body_edge(back_raw, holes=[BADGE])
    body, us, vs = bake_body(front_plain, back_plain, fe, be,
                             highpass(front_plain), highpass(back_plain))
    body = soften_blocks(kill_specks(body))

    fibre = fibre_field(body.shape[:2])
    body = np.clip(body + fibre[..., None] * 3.6, 0, 255)

    # The hem rib, sewn on over the last five centimetres of the body.
    ys = TOP + vs * BODY_LEN * 100 * PXPCM
    edge_cm = np.interp(np.clip(ys, 0, len(fe) - 1), np.arange(len(fe)), fe) / PXPCM
    arc = us[None, :] * 4.0 * edge_cm[:, None]            # cm from the centre front
    zone = np.clip((vs - RIB_START) / .012, 0, 1)[:, None]
    body, rib = cloth_with_rib(body, arc, zone)
    rib_height = rib * zone * .55

    # The tapes' crossing of the shoulder.
    body = paint_shoulder_tapes(body, us, vs, edge_cm, cream)

    # The chest badge.
    u0, v0, du, dv = badge_placement(us, vs, fe)
    body, badge_h = composite_badge(body, u0, v0, du, dv)
    print('badge at u %.3f v %.3f size %.3f x %.3f' % (u0, v0, du, dv))
    if badge_h is None:
        badge_h = np.zeros(body.shape[:2], np.float32)
    print('badge px', int(du * body.shape[1]), 'x', int(dv * body.shape[0]))

    height = rib_height + badge_h * .45 + fibre * .55
    Image.fromarray(np.clip(body, 0, 255).astype(np.uint8)).save(WORK / 'body.png')
    Image.fromarray(((surface_normal(body, height) * .5 + .5) * 255).astype(np.uint8)).save(WORK / 'normal-body.png')
    rough = roughness_map(body, extra=-.06 * badge_h + .015 * fibre)
    Image.fromarray((rough * 255).astype(np.uint8)).save(WORK / 'rough-body.png')

    # The sleeve.
    sleeve, per, tape = bake_sleeve(front_plain, back_plain, CLOTH_TONE, cream)
    usv = (np.arange(SLEEVE_SIZE[0]) + .5) / SLEEVE_SIZE[0]
    vsv = (np.arange(SLEEVE_SIZE[1]) + .5) / SLEEVE_SIZE[1]
    fibre_s = fibre_field((SLEEVE_SIZE[1], SLEEVE_SIZE[0]), seed=5)
    sleeve = np.clip(sleeve + fibre_s[..., None] * 3.6, 0, 255)
    arc_s = usv[None, :] * per[:, None] * 100.0
    zone_s = np.clip((vsv - CUFF_START) / .012, 0, 1)[:, None]
    sleeve, rib_s = cloth_with_rib(sleeve, arc_s, zone_s)
    height_s = rib_s * zone_s * .55 + tape * .22 + fibre_s * .55
    Image.fromarray(np.clip(sleeve, 0, 255).astype(np.uint8)).save(WORK / 'sleeve.png')
    Image.fromarray(((surface_normal(sleeve, height_s) * .5 + .5) * 255).astype(np.uint8)).save(WORK / 'normal-sleeve.png')
    Image.fromarray((roughness_map(sleeve, extra=.015 * fibre_s) * 255).astype(np.uint8)).save(WORK / 'rough-sleeve.png')

    # The hood.
    hood, hood_h = bake_hood(cloth_tone(front_plain))
    Image.fromarray(np.clip(hood, 0, 255).astype(np.uint8)).save(WORK / 'hood.png')
    Image.fromarray(((surface_normal(hood, hood_h, strength=.35) * .5 + .5) * 255).astype(np.uint8)).save(WORK / 'normal-hood.png')
    Image.fromarray((roughness_map(hood) * 255).astype(np.uint8)).save(WORK / 'rough-hood.png')

    # The zip.
    zip_img, zip_h = bake_zip()
    Image.fromarray(np.clip(zip_img, 0, 255).astype(np.uint8)).save(WORK / 'zip.png')
    Image.fromarray(((surface_normal(zip_img, zip_h, strength=.5) * .5 + .5) * 255).astype(np.uint8)).save(WORK / 'normal-zip.png')
    Image.fromarray((roughness_map(zip_img, base=.42) * 255).astype(np.uint8)).save(WORK / 'rough-zip.png')

    for name in ('body', 'sleeve', 'hood', 'zip'):
        img = np.asarray(Image.open(WORK / f'{name}.png'))
        print(name, img.shape, 'mean', img.reshape(-1, 3).mean(0).round(1))


if __name__ == '__main__':
    main()
