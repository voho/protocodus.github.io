"""Paints the lettering of the stages abroad: python scripts/rally/models/paint-signs.py
Writes fun/rally/world/regions/signs.webp. Rows 0 to 2 are the names of hotels.
Below them stand the place signs, two to a row (world/regions/dressing.js)."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONTS = Path('/usr/share/fonts/truetype')
SERIF, SANS = (str(FONTS / f) for f in ('liberation/LiberationSerif-Bold.ttf', 'liberation/LiberationSans-Bold.ttf'))
SIZE, HIGH, ROW = 1024, 2048, 128
atlas = Image.new('RGB', (SIZE * 2, HIGH * 2), '#777')
draw = ImageDraw.Draw(atlas)  # painted at twice the size


def text(box, value, font, color, fill=0.62, spread=0.88):
    x0, y0, x1, y1 = (v * 2 for v in box)
    size = int((y1 - y0) * fill)
    while ImageFont.truetype(font, size).getlength(value) > (x1 - x0) * spread:
        size -= 2
    draw.text(((x0 + x1) / 2, (y0 + y1) / 2), value, fill=color, font=ImageFont.truetype(font, size), anchor='mm')


def panel(box, fill, border=None, width=6, radius=14, back=None):
    x0, y0, x1, y1 = (v * 2 for v in box)
    draw.rectangle((x0, y0, x1, y1), fill=back or fill)
    draw.rounded_rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 2), radius, fill=fill)
    if border:
        draw.rounded_rectangle((x0 + 8, y0 + 8, x1 - 8, y1 - 8), radius, outline=border, width=width)


for row, name in enumerate(('HOTEL BELVÉDÈRE', 'BELVÉDÈRE', 'HOTEL GLACIER DU RHÔNE')):
    box = (0, row * ROW, SIZE, (row + 1) * ROW)
    panel(box, '#efece2', '#8f2f24', 5, 4)
    text(box, name, SERIF, '#8f2f24', 0.66)

WHITE, RED, INK = '#f2f1ec', '#b3262b', '#15171a'
places = [
    ('GLETSCH', '#1f4f9c', WHITE, WHITE), ('FURKAPASS 2429 m', '#1f4f9c', WHITE, WHITE),
    ('RIQUEWIHR', WHITE, RED, INK), ('HUNAWIHR', WHITE, RED, INK),
    ('ZAHARA DE LA SIERRA', WHITE, INK, INK), ('GORDES', WHITE, RED, INK),
    ('ABBAYE DE SÉNANQUE', '#6b4a2f', WHITE, WHITE), ('S. MARTINO IN GRANIA', WHITE, INK, INK),
    ('TORRE A CASTELLO', WHITE, INK, INK), ('CEDAR COVERED BRIDGE', '#6b4226', WHITE, WHITE),
    ('AN FHAHAN', WHITE, INK, INK), ('CEANN SLÉIBHE', '#6b4a2f', WHITE, WHITE),
    ('COM DHÍNEOIL', '#6b4a2f', WHITE, WHITE), ('WHITE DOMES', '#6b4226', WHITE, WHITE),
    ('PLÉHÉREL', WHITE, RED, INK), ('CAP FRÉHEL', '#6b4a2f', WHITE, WHITE),
    ('BẢN LÌM MÔNG', '#1f4f9c', WHITE, WHITE), ('ĐÈO KHAU PHẠ', '#1f4f9c', WHITE, WHITE),
]
for i, (name, fill, border, ink) in enumerate(places):
    x, y = i % 2 * 512, (3 + i // 2) * ROW
    panel((x, y, x + 512, y + ROW), fill, border, 7, 16)
    text((x, y, x + 512, y + ROW), name, SANS, ink, 0.5, 0.86)

out = Path(__file__).resolve().parents[3] / 'fun/rally/world/regions/signs.webp'
atlas.resize((SIZE, HIGH), Image.LANCZOS).save(out, quality=88, method=6)
print(out, out.stat().st_size)
