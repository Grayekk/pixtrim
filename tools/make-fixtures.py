"""
PixTrim – pliki testowe do npm run smoke (własne obrazy generowane kodem, bez cudzych zdjęć).
Wymaga: pip install pillow pillow-heif numpy
Użycie: python tools/make-fixtures.py  →  test/output/fixtures/

- telefon-pionowe-gps.jpg  piksele zapisane poziomo + EXIF Orientation=6 (jak z telefonu), GPS, aparat, data
- iphone.heic              HEIC (HEVC) z EXIF: Apple/iPhone, GPS, data
- przezroczysty.png        PNG z kanałem alfa (półprzezroczyste koło)
- duze-8mb.jpg             ~8 MB zdjęcie 5200×3900 (szum = trudne do kompresji)
- animacja.gif             2 klatki (liczy się pierwsza: czerwona)
- obraz.webp, obraz.avif   pozostałe formaty wejściowe
- partia/zdjecie-01..32.jpg  partia do testu ZIP
"""
import os, sys
import numpy as np
from PIL import Image, ImageDraw
import pillow_heif

pillow_heif.register_heif_opener()
OUT = os.path.join(os.path.dirname(__file__), '..', 'test', 'output', 'fixtures')
os.makedirs(os.path.join(OUT, 'partia'), exist_ok=True)
rng = np.random.default_rng(7)


def photo(w, h, noise=6.0, seed=0):
    """Obraz „jak zdjęcie”: gradient nieba, wzgórza, słońce i szum."""
    r = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    img = np.zeros((h, w, 3), np.float32)
    t = y / h
    img[..., 0] = 90 + 120 * t
    img[..., 1] = 150 + 60 * t
    img[..., 2] = 235 - 80 * t
    hill = h * (0.62 + 0.08 * np.sin(x / w * 6.3 + seed))
    mask = y > hill
    img[mask] = np.stack([60 + 40 * np.sin(x / 37.0), 130 + 30 * np.cos(y / 53.0), 60 + 0 * x], -1)[mask]
    cx, cy, rr = w * 0.72, h * 0.25, min(w, h) * 0.09
    sun = (x - cx) ** 2 + (y - cy) ** 2 < rr ** 2
    img[sun] = [255, 214, 90]
    img += r.normal(0, noise, img.shape).astype(np.float32)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), 'RGB')


def gps_exif(make, model, software, lat, lon, orientation=1):
    ex = Image.Exif()
    ex[0x010F] = make
    ex[0x0110] = model
    ex[0x0131] = software
    ex[0x0132] = '2026:07:14 18:32:05'
    ex[0x0112] = orientation
    exif_ifd = ex.get_ifd(0x8769)
    exif_ifd[0x9003] = '2026:07:14 18:32:05'   # DateTimeOriginal
    exif_ifd[0xA434] = 'iPhone 15 Pro back triple camera 6.86mm f/1.78'  # LensModel
    gps = ex.get_ifd(0x8825)
    def dms(v):
        v = abs(v); d = int(v); m = int((v - d) * 60); s = round(((v - d) * 60 - m) * 60, 2)
        return (float(d), float(m), float(s))
    gps[1] = 'N' if lat >= 0 else 'S'
    gps[2] = dms(lat)
    gps[3] = 'E' if lon >= 0 else 'W'
    gps[4] = dms(lon)
    return ex


# 1) pionowe zdjęcie z telefonu: wyświetlane 1200×1600, zapisane jako 1600×1200 + Orientation=6.
#    Orientation 6 = obróć o 90° w prawo przy wyświetlaniu, więc LEWA krawędź zapisu staje się GÓRĄ.
upright = photo(1200, 1600, seed=1)
d = ImageDraw.Draw(upright)
d.rectangle([0, 0, 1199, 120], fill=(230, 20, 20))          # czerwony pas u góry (po poprawnym obrocie)
d.rectangle([0, 1480, 1199, 1599], fill=(20, 40, 230))      # niebieski pas na dole
stored = upright.transpose(Image.Transpose.ROTATE_90)       # 90° w lewo – odwrotność Orientation=6
stored.save(os.path.join(OUT, 'telefon-pionowe-gps.jpg'), quality=92,
            exif=gps_exif('Apple', 'iPhone 15 Pro', '17.5.1', 52.229676, 21.012229, orientation=6))

# 2) HEIC z „iPhone’a”
h = photo(2016, 1512, seed=2)
ImageDraw.Draw(h).rectangle([0, 0, 2015, 100], fill=(230, 20, 20))
h.save(os.path.join(OUT, 'iphone.heic'), quality=85,
       exif=gps_exif('Apple', 'iPhone 14', '17.2', 50.061947, 19.936856).tobytes())

# 3) PNG z przezroczystością
p = Image.new('RGBA', (800, 600), (0, 0, 0, 0))
dp = ImageDraw.Draw(p)
dp.ellipse([150, 50, 650, 550], fill=(255, 0, 140, 255))
dp.rectangle([0, 0, 120, 120], fill=(0, 120, 255, 128))
p.save(os.path.join(OUT, 'przezroczysty.png'))

# 4) duże ~8 MB
big = photo(5200, 3900, noise=7.0, seed=3)
big.save(os.path.join(OUT, 'duze-8mb.jpg'), quality=95)

# 5) GIF – 2 klatki: czerwona i zielona
f1 = Image.new('RGB', (320, 240), (220, 30, 30))
f2 = Image.new('RGB', (320, 240), (30, 200, 30))
f1.save(os.path.join(OUT, 'animacja.gif'), save_all=True, append_images=[f2], duration=300, loop=0)

# 6) WebP, AVIF
w = photo(1024, 768, seed=4)
w.save(os.path.join(OUT, 'obraz.webp'), quality=85)
w.save(os.path.join(OUT, 'obraz.avif'), quality=70)

# 7) partia 32 zdjęć
for i in range(1, 33):
    photo(2400, 1800, noise=8.0, seed=100 + i).save(os.path.join(OUT, 'partia', f'zdjecie-{i:02d}.jpg'), quality=90)

for n in sorted(os.listdir(OUT)):
    p = os.path.join(OUT, n)
    if os.path.isfile(p):
        print(f'{n:28s} {os.path.getsize(p) / 1e6:7.2f} MB')
