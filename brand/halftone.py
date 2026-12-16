# Turns a FLUX marble render (white statue on black) into the site's maroon halftone look.
# usage: python3 halftone.py raw/in.png out.png [cell] [gamma]
import sys
import numpy as np
from PIL import Image, ImageFilter

BG = np.array([0x5B, 0x09, 0x31], float)
INK = np.array([0xF4, 0xDA, 0xD0], float)

src, dst = sys.argv[1], sys.argv[2]
cell = float(sys.argv[3]) if len(sys.argv) > 3 else 5.0
gamma = float(sys.argv[4]) if len(sys.argv) > 4 else 1.1
mode = sys.argv[5] if len(sys.argv) > 5 else "dark"

im = Image.open(src).convert("L")
S = 2  # supersample
im = im.resize((im.width * S, im.height * S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(S * 0.8))
L0 = np.asarray(im, float) / 255.0
L = np.clip((L0 - 0.06) / 0.9, 0, 1) ** gamma
if mode == "light":
    # statue on cream: background black -> cream, shadows -> maroon dots
    mask = np.asarray(Image.fromarray((np.clip((L0 - 0.05) / 0.08, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(S * 1.5)), float) / 255.0
    L = (1 - np.clip(L * 1.05, 0, 1)) * mask * 0.9 + mask * 0.12
    BG = np.array([0xFD, 0xF6, 0xDC], float)
    INK = np.array([0x8A, 0x2F, 0x58], float)

h, w = L.shape
yy, xx = np.mgrid[0:h, 0:w].astype(float)
c = cell * S
a = np.deg2rad(45)
u = (xx * np.cos(a) + yy * np.sin(a)) / c
v = (-xx * np.sin(a) + yy * np.cos(a)) / c
du = (u - np.round(u)) * c
dv = (v - np.round(v)) * c
d = np.sqrt(du * du + dv * dv)
r = np.sqrt(L) * c * 0.62
cov = np.clip(r - d + 0.75, 0, 1)
# keep a little continuous tone so faces stay readable
cov = np.clip(cov * 0.85 + L * 0.22, 0, 1) * np.clip(L * 25, 0, 1)
out = BG + (INK - BG) * cov[..., None]
img = Image.fromarray(out.astype(np.uint8), "RGB").resize((w // S, h // S), Image.LANCZOS)
img.save(dst, quality=88) if dst.endswith(".jpg") else img.save(dst)
print(dst, img.size)
