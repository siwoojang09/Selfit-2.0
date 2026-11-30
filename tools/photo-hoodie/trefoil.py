#!/usr/bin/env python3
"""The adidas Trefoil, as polygons, for baking onto the chest.

The product photograph carries the badge at roughly 29 x 20 px (the flat lay is
8.55 px/cm), which is far too coarse to read as embroidery once it is stretched
over a 3D chest: it bakes to a grey smudge. The outline below is the mark's own
geometry — the three leaves cut by the three bars — as a triangle/quad list, so
the badge can be rasterised at whatever resolution the atlas needs and keeps a
crisp edge.

Geometry: LDraw part p/logo-adidas-trefoil.dat by Gabriel Läufer, CC BY 4.0.
Coordinates are the file's own (X across, Z up), 59 x 41 units.
"""
import numpy as np
import cv2

# 3 = triangle, 4 = quad, then X/Z pairs (the part's own Y is 0).
_W = 59.0
_RAW = """
4 0 -4 -6.0899 10.2808 -6.7847 7.9303 -7.2869 5.5313
4 0 -4 0 20.5 -1.5 18.9 -2.9019 16.8891
4 0 -4 -7.2869 5.5313 -7.6 3.1 -7.7 -.8
3 -7.7 -.8 -7.5 -4 0 -4
4 0 -8.6 0 -6.3 -25.1 -6.3 -24.6607 -7.1051
4 -26.3 -4 -15.2 2.9 -17.459 4.561 -27.1753 -2.193
4 -27.1 8.7 -29.5 8.5 -29.4427 6.1619 -24.8 8.1
4 -5.2071 12.5674 -6.0899 10.2808 0 -4 -4.1421 14.775
4 -19.8664 5.9988 -22.4 7.2 -27.9261 -.3309 -27.1753 -2.193
3 -2.9019 16.8891 -4.1421 14.775 0 -4
3 -19.8664 5.9988 -27.1753 -2.193 -17.459 4.561
4 -13.5 1.5 -15.2 2.9 -26.3 -4 -11.3 -.8
4 -10.1 -2.3 -11.3 -.8 -26.3 -4 -9 -4
4 -28.549 1.5779 -27.9261 -.3309 -22.4 7.2 -29.1244 3.8448
4 -29.1244 3.8448 -22.4 7.2 -24.8 8.1 -29.4427 6.1619
4 -29.5 8.5 -27.1 8.7 -28.5 8.9 -29.4 9
4 0 -13 0 -11 -21.7 -10.9 -20.9464 -11.7374
4 -9.8948 -18.7847 -7.7249 -19.4916 -4.4 -15.3 -11.9923 -17.8851
4 -14 -16.8 -11.9923 -17.8851 -4.4 -15.3 -16.2 -15.3
4 0 -16.6 0 -15.3 -3.7 -15.3 -2.8 -17.2
4 0 -18.6 -2.8 -17.2 -1.2 -19.3 0 -20.5
4 0 -16.6 -2.8 -17.2 0 -18.6 2.8 -17.2
4 -4.4 -15.3 -7.7249 -19.4916 -5.5 -20 -4.4 -20.1
4 0 -8.6 -24.6607 -7.1051 -24.1597 -7.8733 -23.6 -8.6
4 0 -13 -20.9464 -11.7374 -20.2374 -12.4464 -19.5 -13
4 6.7847 7.9303 6.0899 10.2808 0 -4 7.2869 5.5313
4 1.5 18.9 0 20.5 0 -4 2.9019 16.8891
4 7.6 3.1 7.2869 5.5313 0 -4 7.7 -.8
3 7.7 -.8 0 -4 7.5 -4
4 25.1 -6.3 0 -6.3 0 -8.6 24.6607 -7.1051
4 17.459 4.561 15.2 2.9 26.3 -4 27.1753 -2.193
4 29.4427 6.1619 29.5 8.5 27.1 8.7 24.8 8.1
4 0 -4 6.0899 10.2808 5.2071 12.5674 4.1421 14.775
4 27.9261 -.3309 22.4 7.2 19.8664 5.9988 27.1753 -2.193
3 2.9019 16.8891 0 -4 4.1421 14.775
3 19.8664 5.9988 17.459 4.561 27.1753 -2.193
4 26.3 -4 15.2 2.9 13.5 1.5 11.3 -.8
4 26.3 -4 11.3 -.8 10.1 -2.3 9 -4
4 22.4 7.2 27.9261 -.3309 28.549 1.5779 29.1244 3.8448
4 24.8 8.1 22.4 7.2 29.1244 3.8448 29.4427 6.1619
4 28.5 8.9 27.1 8.7 29.5 8.5 29.4 9
4 21.7 -10.9 0 -11 0 -13 20.9464 -11.7374
4 4.4 -15.3 7.7249 -19.4916 9.8948 -18.7847 11.9923 -17.8851
4 4.4 -15.3 11.9923 -17.8851 14 -16.8 16.2 -15.3
4 3.7 -15.3 0 -15.3 0 -16.6 2.8 -17.2
4 1.2 -19.3 2.8 -17.2 0 -18.6 0 -20.5
4 5.5 -20 7.7249 -19.4916 4.4 -15.3 4.4 -20.1
4 24.1597 -7.8733 24.6607 -7.1051 0 -8.6 23.6 -8.6
4 20.2374 -12.4464 20.9464 -11.7374 0 -13 19.5 -13
"""


def polygons():
    out = []
    for line in _RAW.strip().splitlines():
        f = [float(t) for t in line.split()]
        n = int(f[0])
        pts = [(f[1 + 2 * i], f[2 + 2 * i]) for i in range(n)]
        out.append(pts)
    return out


def mask(width, height, sup=4, soft=1.0):
    """Coverage of the mark inside a `width` x `height` box, 0..1 float."""
    w, h = int(width * sup), int(height * sup)
    # The mark is 59 wide and 41 tall; fit it to the box, keeping its shape.
    sx, sy = w / 2 / (_W / 2), h / 2 / 20.5
    img = np.zeros((h, w), np.uint8)
    for pts in polygons():
        xy = np.array([[(p[0] + _W / 2) * sx, (20.5 - p[1]) * sy] for p in pts], np.int32)
        cv2.fillPoly(img, [xy], 255)
    img = cv2.resize(img, (int(width), int(height)), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    if soft:
        img = cv2.GaussianBlur(img, (0, 0), soft * width / 240)
    return np.clip(img, 0, 1)
