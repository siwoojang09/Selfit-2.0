#!/usr/bin/env python3
"""Bake the two MUSINSA frames into a cylindrical suiting atlas per leg.

Layout of one atlas (u across, v down):
  0.00-0.25  front, centre front -> outer seam
  0.25-0.50  back,  outer seam  -> centre back
  0.50-0.75  back,  centre back -> inner seam
  0.75-1.00  front, inner seam  -> centre front
which is exactly the angle the cloth generator writes as u = angle / 2pi.

Above the crotch the row still belongs to the seat, so the strip spans the whole
front/back panel; below it the same strip spans only that leg's visible half.
The two are blended by the pattern's own fork value, so the cloth flows instead
of stepping.

The pair is photographed on a model, and the knit sweater hangs over the top of
the band at the back: those rows are filled from the front frame's own band,
which is the same strip of cloth seen from the other side.
"""
import json, pathlib
import numpy as np
import cv2
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / '.devtest' / 'photo-slacks'
SIZE = 2048
STRIP = SIZE // 4

photos = {tag: np.asarray(Image.open(OUT / f'{tag}-cut.png').convert('RGB')).astype(np.float32)
          for tag in ('front', 'back')}
edges = {tag: np.load(OUT / f'{tag}-edges.npz') for tag in ('front', 'back')}
guide = np.load(OUT / 'pieces.npz')['guide']
land = json.loads(np.load(OUT / 'pieces.npz')['landmarks'][0])

# Rows of the back atlas that the sweater covers, as a fraction of the garment's
# length: the band, and the first centimetres of the seat behind it.
COVERED = .075
BAND = .045


def sample(img, xs, ys):
    h, w, _ = img.shape
    xs = np.clip(xs, 0, w - 1.001)
    ys = np.clip(ys, 0, h - 1.001)
    x0 = np.floor(xs).astype(np.int32); y0 = np.floor(ys).astype(np.int32)
    fx = (xs - x0)[..., None]; fy = (ys - y0)[..., None]
    a = img[y0, x0]; b = img[y0, x0 + 1]; c = img[y0 + 1, x0]; d = img[y0 + 1, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def row_guides(tag):
    e = edges[tag]
    top, hem, crotch = float(e['top']), float(e['hem']), float(e['crotch'])
    L, R = e['left'], e['right']
    GL, GR = e['gap_left'], e['gap_right']
    ys = np.arange(photos[tag].shape[0], dtype=np.float64)
    # Above the split the inner line stays where the legs fold together.
    gl = np.where(ys < crotch, GL[int(crotch)] if crotch < len(GL) else (L + R).mean() / 2, GL)
    gr = np.where(ys < crotch, GR[int(crotch)] if crotch < len(GR) else (L + R).mean() / 2, GR)
    inset = 14.0
    Ll = L + inset; Rr = R - inset
    return dict(top=top, hem=hem, crotch=crotch, left=Ll, right=Rr,
                gl=gl - inset, gr=gr + inset, mid=(L + R) / 2)


G = {tag: row_guides(tag) for tag in ('front', 'back')}


def build_atlas(side):
    out = np.zeros((HEIGHT, SIZE, 3), np.float32)
    vrow = np.linspace(0, 1, HEIGHT)
    f = np.interp(vrow, guide[:, 0], guide[:, 1])
    us = (np.arange(SIZE) + .5) / SIZE
    for tag in ('front', 'back'):
        e = G[tag]
        py = e['top'] + 8 + vrow * (e['hem'] - e['top'] - 16)
        rows = np.arange(len(e['left']))
        L = np.interp(py, rows, e['left']); R = np.interp(py, rows, e['right'])
        gl = np.interp(py, rows, e['gl']); gr = np.interp(py, rows, e['gr'])
        mid = (L + R) / 2
        if side > 0:
            edge, other, crotch = R, L, gr
        else:
            edge, other, crotch = L, R, gl
        centre_leg = (edge + crotch) / 2
        C = mid * (1 - f) + centre_leg * f
        I = other * (1 - f) + crotch * f
        E = edge
        for k, (u0, a, b) in enumerate(((0.0, C, E), (0.25, E, C), (0.5, C, I), (0.75, I, C))):
            if (tag == 'front') != (k in (0, 3)):
                continue
            lo = int(k * STRIP); hi = lo + STRIP
            t = (us[lo:hi] - u0) / .25
            xs = a[:, None] * (1 - t)[None, :] + b[:, None] * t[None, :]
            ys = np.repeat(py[:, None], xs.shape[1], axis=1)
            out[:, lo:hi] = sample(photos[tag], xs, ys)
    # The waistband's top edge and the hem's underside sit against the empty
    # backdrop; holding those rows at clean cloth keeps a light rim from being
    # baked along the garment's own edge.
    edge = 18
    out[:edge] = out[edge]
    out[-edge:] = out[-edge - 1]
    # The unwrap changes from the whole seat to one leg's half at the fork, and
    # the two mappings carry different amounts of the studio's key light: the
    # seat rows are darker than the leg rows by a fifth, which the eye reads as a
    # pressed crease across the thighs. Each strip's own row brightness is
    # levelled to a slowly varying target, so the light gradient that comes from
    # the photograph goes and the tucks, seams and weave stay.
    for k in range(4):
        lo2, hi2 = k * STRIP, (k + 1) * STRIP
        strip = out[:, lo2:hi2]
        rowm = (strip @ np.array([.213, .715, .072], np.float32)).mean(1)
        target = cv2.GaussianBlur(rowm.reshape(-1, 1), (1, 1), 0)[:, 0]
        target = cv2.GaussianBlur(rowm.reshape(-1, 1), (1, 61), 22)[:, 0]
        gain = np.clip(target / np.maximum(rowm, 1e-3), .78, 1.28)
        out[:, lo2:hi2] = strip * gain[:, None, None]
    # The row where the unwrap changes from the whole seat to one leg's half
    # moves the sampled column sideways, and the tucks' shadow makes that move
    # read as a hard horizontal step across the thighs. A vertical blur over
    # that band alone takes the step out and leaves the tucks above and the
    # legs below exactly as photographed.
    lo, hi = int(.205 * HEIGHT), int(.445 * HEIGHT)
    top_row = out[lo - 1].copy()
    low_row = out[hi].copy()
    t = np.linspace(0, 1, hi - lo + 2)[1:-1][:, None, None]
    morph = top_row[None] * (1 - t) + low_row[None] * t
    out[lo:hi] = morph
    # The centre front is the wrap of the unwrap, so the photo's own pressed
    # crease falls on the atlas edge and doubles into a white line down the
    # middle of the finished trouser. Blurring across that edge keeps the press
    # but takes the blown-out line away.
    roll = np.roll(out, SIZE // 2, axis=1)
    soft = cv2.GaussianBlur(roll, (15, 1), 6)
    mid = SIZE // 2
    roll[:, mid - 9:mid + 9] = soft[:, mid - 9:mid + 9]
    out = np.roll(roll, -SIZE // 2, axis=1)
    # feather the two side seams between front and back strips
    soft = 26
    r = np.linspace(0, np.pi / 2, soft)[:, None]
    w = (np.sin(r) ** 2)
    for boundary in (STRIP, 3 * STRIP):
        a = out[:, boundary - soft:boundary][:, ::-1]
        b = out[:, boundary:boundary + soft]
        blend = a * (1 - w) + b * w
        out[:, boundary - soft:boundary] = blend[:, ::-1]
        out[:, boundary:boundary + soft] = blend
    return out


def repair_back(atlas):
    """Fill the rows the sweater covers with the front frame's own band.

    The band is one strip of cloth all the way round, so the front view of it is
    the same fabric and the same roll: the front strip is mirrored about the
    side seam and laid into the back's two strips, which runs outer seam ->
    centre back -> inner seam exactly as they are unwrapped.
    """
    lo = int(COVERED * HEIGHT)
    band = int(BAND * HEIGHT)
    tile = atlas[:band, 0:STRIP]                      # front, centre -> outer
    block = np.concatenate([tile[:, ::-1], tile], axis=1)   # outer -> centre -> outer
    atlas[:band, STRIP:3 * STRIP] = block
    # Below the band, ease into the back's own first clean row.
    clean = atlas[lo, STRIP:3 * STRIP].copy()
    tail = atlas[band:lo, STRIP:3 * STRIP].copy()
    for i in range(lo - band):
        t = (i + 1) / float(max(lo - band, 1))
        t = t * t * (3 - 2 * t)
        atlas[band + i, STRIP:3 * STRIP] = tail[i] * (1 - t) + clean * t
    return atlas


def normal_from(img, strength=0.55):
    """Relief from the weave and the seams, read only as a gentle tilt."""
    lum = img @ np.array([.213, .715, .072], np.float32)
    fine = lum - cv2.GaussianBlur(lum, (0, 0), 3.0)
    fine = cv2.GaussianBlur(fine, (0, 0), .6)
    gy, gx = np.gradient(fine)
    grad = np.maximum(np.hypot(gx, gy), 1e-6)
    scale = .26 * strength / max(float(np.percentile(grad, 90)), 1e-6)
    nx = np.clip(-gx * scale, -1, 1)
    ny = np.clip(gy * scale, -1, 1)
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.dstack([nx / ln, ny / ln, nz / ln])


def roughness_from(img):
    """Suiting is matte: the weave scatters, the pressing keeps a soft sheen."""
    lum = img @ np.array([.213, .715, .072], np.float32)
    base = cv2.GaussianBlur(lum, (0, 0), 18)
    fine = lum - base
    r = .93 - .035 * (fine / 20.0) - .02 * (base - 90) / 90.0
    return np.clip(r, .74, .99)


HEIGHT = SIZE


def smoothstep(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)

if __name__ == '__main__':
    front_left = None
    for side in (-1, 1):
        col = build_atlas(side)
        col = repair_back(col)
        tag = 'right' if side < 0 else 'left'
        Image.fromarray(np.clip(col * 1.08, 0, 255).astype(np.uint8)).save(OUT / f'atlas-{tag}.png')
        nrm = normal_from(col)
        Image.fromarray(((nrm * .5 + .5) * 255).astype(np.uint8)).save(OUT / f'normal-{tag}.png')
        rough = roughness_from(col)
        Image.fromarray((np.clip(rough, 0, 1) * 255).astype(np.uint8)).save(OUT / f'rough-{tag}.png')
        print(tag, 'atlas mean', col.reshape(-1, 3).mean(0).round(1))
