"""Original painted panels, chalk menus and trade signs. Run with Pillow.
Coordinates match vineyard-shops.js. No runtime fonts or external artwork."""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

REGIONS = Path(__file__).resolve().parents[3] / 'fun/rally/world/regions'
SCALE = 2
FONTS = [
    ('Times New Roman Bold', 'LiberationSerif-Bold'),
    ('Times New Roman Bold Italic', 'LiberationSerif-BoldItalic'),
    ('Arial Narrow Bold', 'LiberationSansNarrow-Bold'),
    ('Times New Roman Italic', 'LiberationSerif-Italic'),
]

# Painted fascia, chalkboard in four lines, signboard in two lines.
TRADES = {
    'alsace': (
        ['CAFÉ DU BEFFROI', 'Boulangerie', 'VINS D’ALSACE', 'Au Raisin d’Or',
         'AUBERGE DU CERF', 'Pains d’épices', 'FROMAGERIE', 'Fleurs des Vignes',
         'BRASSERIE', 'La Poterie', 'MAISON DES VINS', 'Au Vieux Four'],
        ['Le Café|Expresso|Petit déjeuner|Chocolat', 'Le Caveau|Riesling|Pinot gris|Muscat',
         'À la cave|Dégustation|Grands crus|Crémant', 'Winstub|Flammekueche|Choucroute|Tarte du jour',
         'Le Fournil|Bretzels|Kougelhopfs|Brioches', 'Le Logis|Chambres|et table|d’hôtes',
         'La Boutique|Faïence|Grès d’Alsace|Poteries', 'Du terroir|Munster|Pain fermier|Miel de sapin'],
        ['CAFÉ|du Beffroi', 'AU FOUR|du boulanger', 'VINS|d’Alsace', 'AU CERF|Auberge', 'POTERIE|Grès et terre', 'FLEURS|des Vignes'],
    ),
    'provence': (
        ['CAFÉ DE LA PLACE', 'Pain de campagne', 'MOULIN À HUILE', 'Le Vieux Mas',
         'CHAMBRES D’HÔTES', 'Lavande fine', 'ÉPICERIE', 'Miel du Luberon',
         'LE MARCHÉ', 'Poterie du Vallon', 'DISTILLERIE', 'Au Petit Jardin'],
        ['Le Café|Expresso|Diabolo|Citron pressé', 'Au verre|Rosé du pays|Blanc sec|Jus de raisin',
         'Le Moulin|Huile vierge|Olives noires|Tapenade', 'Le Mas|Plat du jour|Aïoli|Tarte aux fruits',
         'Du four|Fougasse|Pain au levain|Navettes', 'Le Jardin|Chambres|et table|d’hôtes',
         'Lavande|Sachets|Savons|Huile essentielle', 'La Ruche|Miel de fleurs|Garrigue|Lavande'],
        ['CAFÉ|de la Place', 'AU PAIN|du matin', 'LE MAS|Table du pays', 'LAVANDE|du Vallon', 'POTERIE|Terres du sud', 'MIEL|du Luberon'],
    ),
    'tuscany': (
        ['CAFFÈ DEL BORGO', 'Antico Forno', 'OLIO TOSCANO', 'Osteria del Pozzo',
         'AGRITURISMO', 'Alimentari', 'PECORINO', 'La Cantina',
         'VINO E OLIO', 'Ceramiche', 'PODERE DEL COLLE', 'Alla Torre'],
        ['Caffè|Espresso|Cappuccino|Cornetti', 'Enoteca|Rosso toscano|Vino bianco|Vin santo',
         'Frantoio|Olio nuovo|Bruschetta|Degustazione', 'Osteria|Pici all’aglione|Ribollita|Cantucci',
         'Il Forno|Pane toscano|Schiacciata|Biscotti', 'Podere|Camere|Cucina|del territorio',
         'Bottega|Pecorino|Salumi|Olio e vino', 'La Torre|Tagliere|Panzanella|Dolci di casa'],
        ['CAFFÈ|del Borgo', 'FORNO|Pane e dolci', 'CANTINA|Vino e olio', 'PODERE|del Colle', 'BOTTEGA|Alimentari', 'OSTERIA|Cucina senese'],
    ),
}

# Mineral pigments with a gold or off-white pinstripe.
PALETTE = [
    ('#213c44', '#fff0c8', '#e3b46d'), ('#8d332b', '#fff5ce', '#ffbc68'),
    ('#274930', '#ffe6ad', '#eaba69'), ('#663134', '#ffdf9a', '#f4b770'),
    ('#ffebc5', '#68422d', '#a0653d'), ('#415581', '#fff1cb', '#c4bcaf'),
    ('#f4dbab', '#733620', '#bd803e'), ('#2f5945', '#fff2c2', '#f3a978'),
    ('#79322c', '#ffeec5', '#eea751'), ('#e6d9ae', '#233f5c', '#558193'),
    ('#343148', '#ffefc3', '#daac6c'), ('#996034', '#fff3ce', '#fbd782'),
]


def font(index, size):
    mac, linux = FONTS[index]
    candidates = [Path('/System/Library/Fonts/Supplemental') / (mac + '.ttf')]
    for family in ('liberation', 'liberation2'):
        for name in (linux, linux.replace('Narrow', '')):
            candidates.append(Path('/usr/share/fonts/truetype') / family / (name + '.ttf'))
    face = next(path for path in candidates if path.exists())
    return ImageFont.truetype(str(face), size)


class Panel:
    def __init__(self, image, x, y, w, h, back, ink, gold):
        self.x, self.y, self.w, self.h = x, y, w, h
        self.d = ImageDraw.Draw(image)
        self.back, self.ink, self.gold = back, ink, gold
        self.d.rectangle(self.bounds(0, 0, w - 0.1, h - 0.1), fill=back)
        for margin, width in ((7, 2), (11, 0.7)):
            self.d.rounded_rectangle(self.bounds(margin, margin, w - margin, h - margin),
                                     3 * SCALE, outline=gold, width=round(width * SCALE))

    def point(self, x, y):
        return (x + self.x) * SCALE, (y + self.y) * SCALE

    def bounds(self, a, b, c, d):
        return *self.point(a, b), *self.point(c, d)

    def label(self, y, text, size, index, col=None, pad=31):
        f = font(index, round(size * SCALE))
        if f.getlength(text) > (self.w - pad) * SCALE:
            f = font(index, int((self.w - pad) * SCALE * f.size / f.getlength(text)))
        a, b, c, d = self.d.textbbox((0, 0), text, font=f)
        centre = self.point(self.w / 2, y)
        self.d.text((centre[0] - (a + c) / 2, centre[1] - (b + d) / 2), text, fill=col or self.ink, font=f)

    def dot(self, x, y, r, col):
        self.d.ellipse(self.bounds(x - r, y - r, x + r, y + r), fill=col)

    def line(self, pts, ink, w=2):
        self.d.line([self.point(*p) for p in pts], fill=ink, width=round(w * SCALE), joint='curve')

    def motif(self, kind):
        # The cartouche is centred at (85, 82) on a 170 x 168 board.
        self.d.ellipse(self.bounds(48, 47, 122, 121), outline=self.gold, width=2 * SCALE)
        if kind == 'coffee':
            self.d.ellipse(self.bounds(94, 77, 111, 92), outline=self.ink, width=3 * SCALE)
            self.d.rounded_rectangle(self.bounds(65, 75, 101, 100), 7 * SCALE, fill=self.ink)
            self.line([(62, 103), (107, 103)], self.gold, 3)
            for x in (74, 84, 94):
                self.line([(x, 71), (x + 2, 67), (x - 2, 63), (x, 59)], self.gold)
        elif kind == 'ear':
            for a in range(-1, 2):
                self.line([(85 + 2 * a, 110), (85 + 17 * a, 61 + abs(a) * 6)], self.gold)
                for i in range(5):
                    x, y = 85 + (16 - 2 * i) * a, 64 + i * 6 + abs(a) * 5
                    self.line([(x - 5, y), (x, y + 6), (x + 5, y)], self.ink, 3)
        elif kind == 'grapes':
            for j in range(4):
                for i in range(4 - j):
                    self.dot(85 + 12 * (i - 1.5 + j / 2), 75 + 10 * j, 5.3, self.ink)
            self.line([(85, 73), (85, 65), (72, 60)], self.gold, 3)
            self.d.ellipse(self.bounds(86, 59, 102, 65), fill=self.gold)
        elif kind == 'pecorino':
            self.d.ellipse(self.bounds(60, 80, 110, 102), fill=self.gold)
            self.d.rectangle(self.bounds(60, 75, 110, 92), fill=self.gold)
            self.d.ellipse(self.bounds(60, 63, 110, 86), fill=self.ink)
            self.line([(85, 75), (110, 75), (99, 83), (85, 75)], self.back, 2)
            self.line([(99, 83), (99, 100)], self.back, 2)
            self.line([(62, 86), (71, 91), (85, 94), (92, 93)], self.back, 1)
        elif kind == 'osteria':
            self.d.ellipse(self.bounds(69, 68, 101, 100), fill=self.ink)
            self.d.ellipse(self.bounds(75, 74, 95, 94), outline=self.gold, width=2 * SCALE)
            for x in (61, 108):
                self.line([(x, 70), (x, 102)], self.ink, 3)
            self.line([(105, 78), (105, 65), (110, 74), (110, 84), (105, 84)], self.ink, 2)
            self.line([(57, 67), (57, 78), (65, 78), (65, 67)], self.ink, 2)
        elif kind == 'bee':
            for x in (74, 96):
                self.d.ellipse(self.bounds(x - 10, 64, x + 10, 91), fill=self.ink)
            self.d.ellipse(self.bounds(76, 69, 94, 104), fill=self.gold)
            for y in (78, 87, 96):
                self.line([(76, y), (94, y)], self.back, 4)
            self.dot(85, 68, 6, self.gold)
        elif kind == 'jug':
            self.d.ellipse(self.bounds(91, 70, 109, 90), outline=self.ink, width=4 * SCALE)
            self.d.ellipse(self.bounds(67, 74, 101, 106), fill=self.ink)
            self.d.rectangle(self.bounds(76, 63, 94, 87), fill=self.ink)
            self.line([(72, 64), (97, 64)], self.gold, 4)
            self.line([(67, 90), (101, 90)], self.back, 5)
        elif kind == 'lavender':
            for i in (-1, 0, 1):
                self.line([(85, 109), (85 + 18 * i, 65 + abs(i) * 6)], self.gold, 2)
                for k in range(5):
                    self.dot(85 + (18 - k * 2) * i + (2 if k % 2 else -2), 60 + abs(i) * 6 + 4 * k, 3.2, self.ink)
        elif kind == 'stag':
            self.d.ellipse(self.bounds(75, 76, 95, 107), fill=self.ink)
            for side in (-1, 1):
                self.line([(85, 88), (85 + 17 * side, 72), (85 + 19 * side, 64)], self.gold, 3)
                for i in (0, 1):
                    self.line([(85 + (7 + i * 6) * side, 80 - i * 4),
                               (85 + (6 + i * 6) * side, 62 + i * 4)], self.gold, 3)
        else:
            for i in range(10):
                a = math.tau * i / 10
                self.dot(85 + 18 * math.cos(a), 84 + 18 * math.sin(a), 7.5, self.ink)
            self.dot(85, 84, 10, self.gold)


    def stork(self):
        # White stork on its nest, a familiar roofline in the Haut-Rhin.
        red, black = '#bf4938', '#212d35'
        self.d.ellipse(self.bounds(17, 18, 153, 150), outline=self.gold, width=2 * SCALE)
        self.dot(109, 55, 24, self.gold)
        for i in range(5):
            self.line([(37 + i * 6, 116 + 5 * i), (66, 122 + i * 2), (128 - i * 7, 116 + 5 * i)], self.gold)
        for x in (72, 81):
            self.line([(x + 2, 91), (x, 114), (x + 5, 120)], red, 3)
        self.d.ellipse(self.bounds(50, 69, 104, 100), fill=self.ink)
        self.line([(84, 83), (100, 68), (92, 53), (100, 41)], self.ink, 12)
        self.dot(103, 39, 9, self.ink)
        self.line([(106, 40), (132, 47), (110, 44)], red, 3)
        self.dot(104, 38, 2, black)
        self.line([(84, 80), (67, 82), (41, 101), (61, 94), (78, 93)], black, 6)
        self.line([(76, 80), (68, 85), (59, 90)], self.ink, 2)

    def sundial(self, area):
        # Equinoctial hour lines projected on each south-facing wall.
        lat, east = (43.22, 2.25) if area == 'tuscany' else (43.91, 13.22)
        phi, a = map(math.radians, [lat, east])
        x, y = 85, 57
        for hour in range(-5, 6):
            h = hour * math.pi / 12
            dx = math.cos(phi) * math.sin(h)
            dy = math.cos(a) * math.cos(h) - math.sin(phi) * math.sin(a) * math.sin(h)
            r = math.hypot(dx, dy)
            end = lambda radius: (x + dx / r * radius, y + dy / r * radius)
            self.line([end(17), end(52)], self.ink, 1.5 if hour == 0 else 1)
            u, v = end(63)
            number = ['VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'I', 'II', 'III', 'IV', 'V'][hour + 5]
            self.d.text(self.point(u, v), number, fill=self.ink, font=font(0, 17), anchor='mm')
            self.dot(*end(53), 1.4, self.gold)
        for i in range(16):
            c, s = math.cos(i * math.pi / 8), math.sin(i * math.pi / 8)
            self.line([(x + 12 * c, y + 12 * s), (x + 21 * c, y + 21 * s)], self.gold, 2)
        self.dot(x, y, 13, self.gold)
        self.dot(x, y, 9, '#facc61')
        self.label(26, 'MERIDIANA' if area == 'tuscany' else 'CARPE DIEM', 14, 0)
        self.label(140, 'MDCCCXLII' if area == 'tuscany' else '1785', 12, 0)
        for side in (-1, 1):
            for i in range(5):
                x = 85 + side * (61 - i * 5)
                y = 104 + i * 7
                self.line([(x - side * 4, y + 6), (x, y), (x + side * 3, y - 7)], self.ink, 2)
                self.line([(x, y), (x + side * (4 if i % 2 else -3), y - 3)], self.gold, 4)
                self.dot(x, y + 4, 2, self.ink)


def paint(area):
    image = Image.new('RGB', (1024 * SCALE, 1024 * SCALE))
    signs, menus, crests = TRADES[area]
    for i, caption in enumerate(signs):
        p = Panel(image, i % 2 * 512, i // 2 * 112, 512, 112, *PALETTE[i])
        p.label(57, caption, 67 if i % 2 else 59, 1 if i % 2 else 0, pad=97)
        for x in (30, 482):
            p.line([(x - 10, 56), (x, 46), (x + 10, 56), (x, 66), (x - 10, 56)], p.gold)
            p.dot(x, 56, 3, p.ink)
            p.line([(x, 24), (x, 41)], p.gold)
            p.line([(x, 71), (x, 88)], p.gold)
    for i, lines in enumerate(menus):
        p = Panel(image, 128 * i, 672, 128, 184, '#222e2b', '#ffecce', '#dbb97e')
        title, *items = lines.split('|')
        p.label(36, title, 26, 1, p.gold)
        p.line([(25, 55), (103, 55)], p.gold, 1)
        for j, caption in enumerate(items):
            p.label(78 + j * 30, caption, 17, 3)
        p.dot(64, 162, 2.5, p.gold)
    motifs = ['coffee', 'ear', 'grapes', {'alsace': 'stag', 'provence': 'lavender', 'tuscany': 'flower'}[area],
              'pecorino' if area == 'tuscany' else 'jug',
              {'alsace': 'flower', 'provence': 'bee', 'tuscany': 'osteria'}[area]]
    strip = Image.new('RGB', (7 * 170 * SCALE, 168 * SCALE))
    for i, caption in enumerate(crests):
        p = Panel(strip, i * 170, 0, 170, 168, *PALETTE[[0, 1, 2, 5, 6, 8][i]])
        title, line = caption.split('|')
        p.label(30, title, 21, 0)
        p.label(139, line, 20, 1)
        p.motif(motifs[i])
    if area == 'alsace':
        Panel(strip, 6 * 170, 0, 170, 168, '#395e7b', '#fff6db', '#f3ac4e').stork()
    else:
        pigments = ('#274a7d', '#dd8f22') if area == 'tuscany' else ('#7b3731', '#d48535')
        Panel(strip, 6 * 170, 0, 170, 168, '#ffefc4', *pigments).sundial(area)
    image.paste(strip.resize((1022 * SCALE, 168 * SCALE), Image.Resampling.LANCZOS), (0, 856 * SCALE))
    output = REGIONS / area / 'shops.webp'
    image.resize((1024, 1024), Image.Resampling.LANCZOS).save(output, quality=90, method=6)
    print(area, output.stat().st_size)


if __name__ == '__main__':
    for area in TRADES:
        paint(area)
