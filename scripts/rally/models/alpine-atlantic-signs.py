"""Paint our three sets of fascia boards, hanging signs and travel posters.
Run with Python and Pillow. Five name panels sit above eight square pictures."""
from pathlib import Path
import math
from PIL import Image, ImageDraw, ImageFont

REGIONS = Path(__file__).resolve().parents[3] / 'fun/rally/world/regions'
FONTS = Path('/usr/share/fonts/truetype')
MAC = Path('/System/Library/Fonts/Supplemental')


def font(name, size):
    serif, sans, italic = 'LiberationSerif-Bold', 'LiberationSans-Bold', 'LiberationSerif-BoldItalic'
    filename = {'serif': serif, 'sans': sans, 'italic': italic}[name] + '.ttf'
    fallback = {'serif': 'Georgia Bold', 'sans': 'Arial Bold', 'italic': 'Georgia Bold Italic'}[name] + '.ttf'
    paths = [FONTS / family / filename for family in ('liberation2', 'liberation')]
    return ImageFont.truetype(str(next((p for p in paths if p.exists()), MAC / fallback)), size)


def lettering(draw, point, text, width, height, ink, face='serif'):
    # Size to the actual extents, including the accents on Gaelic and French names.
    probe = font(face, 96).getbbox(text)
    size = int(96 * min(width / (probe[2] - probe[0]), height / (probe[3] - probe[1])))
    f = font(face, max(size, 10))
    a, b, c, d = f.getbbox(text)
    draw.text((point[0] - (a + c) / 2, point[1] - (b + d) / 2), text, ink, font=f)


def shop(text, ground, ink, trim, face='serif'):
    image = Image.new('RGB', (2048, 256), ground)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((14, 14, 2034, 242), 23, outline=trim, width=6)
    for x in (97, 1951):
        draw.polygon([(x-26, 128), (x, 95), (x+26, 128), (x, 161)], trim)
        for y in (55, 201):
            draw.line((66 if x < 128 else 1764, y, 284 if x < 128 else 1982, y), trim, 3)
    lettering(draw, (1024, 128), text, 1680, 164, ink, face)
    return image


def emblem(symbol, name, ground, ink, trim):
    image = Image.new('RGB', (512, 512), ground)
    d = ImageDraw.Draw(image)
    d.rounded_rectangle((15, 15, 497, 497), 48, outline=trim, width=10)
    d.rounded_rectangle((28, 28, 484, 484), 36, outline=trim, width=2)
    if symbol == 'bread':
        for x in (165, 256, 347):
            d.rounded_rectangle((x-38, 84-26*(x == 256), x+38, 312), 38, trim)
            for y in (118, 169, 220):
                d.line((x-22, y+28, x+19, y), ground, 10)
    elif symbol == 'mug':
        d.arc((260, 119, 391, 261), -95, 92, fill=ink, width=22)
        d.rounded_rectangle((149, 90, 328, 300), 22, trim)
        for x in (186, 239, 292):
            d.line((x, 166, x, 259), ground, 12)
            d.ellipse((x-49, 74, x+47, 150), ink)
    elif symbol == 'cup':
        d.ellipse((133, 268, 382, 304), trim)
        d.ellipse((311, 157, 391, 239), outline=ink, width=17)
        d.pieslice((151, 34, 349, 280), 0, 180, ink)
        for dx in (-38, 2, 42):
            d.line([(244 + dx + 8*math.sin(y*.086), y) for y in range(63, 135)], trim, 8)
    elif symbol == 'lighthouse':
        d.polygon([(210, 264), (232, 123), (280, 123), (304, 264)], ink)
        d.rectangle((217, 101, 295, 139), trim)
        d.polygon([(204, 100), (256, 47), (308, 100)], ink)
        for s in (-1, 1):
            d.polygon([(256+s*52, 114), (256+s*164, 87), (256+s*156, 142)], trim)
        for y in (268, 299):
            d.line([(x, y + 9*math.sin(x*.056)) for x in range(99, 414)], ink, 11)
    elif symbol == 'mountain':
        d.ellipse((268, 78, 397, 207), trim)
        d.polygon([(74, 299), (212, 65), (286, 187), (322, 138), (443, 299)], ink)
        d.polygon([(118, 299), (211, 136), (196, 219), (226, 205), (247, 264), (374, 299)], ground)
    elif symbol == 'churn':
        d.arc((163, 61, 349, 239), 175, 365, ink, 10)
        d.polygon([(174, 288), (174, 169), (212, 139), (212, 103), (300, 103), (300, 139), (338, 169), (338, 288)], trim)
        d.rectangle((185, 87, 326, 115), ink)
        d.line((170, 265, 342, 265), ground, 7)
    elif symbol == 'apple':
        for x in (214, 298):
            d.ellipse((x-83, 114, x+83, 300), trim)
        d.line((255, 164, 234, 74), ink, 13)
        d.polygon([(251, 112), (275, 60), (347, 65), (319, 99)], ink)
    elif symbol == 'bike':
        for x in (161, 351):
            d.ellipse((x-66, 211-66, x+66, 211+66), outline=ink, width=11)
        d.line([(351, 211), (299, 112), (161, 211), (247, 211), (299, 112), (211, 114), (247, 211)], trim, 15)
        d.line((211, 114, 198, 83, 166, 83), ink, 14)
        d.line((299, 112, 286, 72, 338, 72), ink, 13)
    else:
        d.polygon([(90, 194), (256, 66), (422, 194)], trim)
        d.rectangle((128, 190, 384, 301), ink)
        d.rectangle((226, 210, 286, 301), ground)
        for x in (159, 312):
            d.rectangle((x, 211, x+37, 254), ground)
    lettering(d, (256, 393), name, 400, 91, ink)
    return image


def card(title, *items, ground='#213336', ink='#f5ecd0', trim='#edc17a'):
    image = Image.new('RGB', (512, 512), ground)
    d = ImageDraw.Draw(image)
    d.rectangle((22, 22, 489, 489), outline=trim, width=5)
    lettering(d, (256, 102), title, 422, 62, trim)
    d.line((108, 167, 404, 167), ink, 3)
    step = 264 / len(items)
    for i, item in enumerate(items):
        lettering(d, (256, 184 + step * (i + .5)), item, 395, min(43, step*.64), ink, 'italic')
    return image


def poster(title, caption, sky, sea, peak, red, train=False):
    image = Image.new('RGB', (512, 512), '#f9ecc9')
    d = ImageDraw.Draw(image)
    d.rectangle((20, 20, 492, 399), sky)
    d.ellipse((280, 118, 392, 230), '#ffdfa0')
    d.polygon([(20, 271), (130, 131), (208, 235), (259, 186), (328, 242), (492, 169), (492, 397), (20, 397)], peak)
    d.rectangle((20, 295, 492, 397), sea)
    if train:
        d.polygon([(58, 223), (130, 130), (204, 231), (149, 200), (128, 176), (116, 208), (106, 194)], '#f8f2e0')
        d.polygon([(20, 331), (492, 273), (492, 302), (20, 362)], red)
        for i in range(12):
            x = 26 + 37*i
            d.rectangle((x, 334-i*4.6, x+22, 345-i*4.6), '#fbede1')
        d.rectangle((277, 260, 407, 315), peak)
        d.rectangle((337, 211, 394, 315), peak)
        for i in range(5):
            d.ellipse((311-i*38, 208-i*17, 350-i*31, 246-i*12), '#fbede1')
    else:
        d.polygon([(20, 302), (154, 266), (243, 339), (378, 373), (492, 376), (492, 397), (20, 397)], '#92a457')
        d.polygon([(286, 341), (411, 341), (384, 358), (304, 358)], peak)
        d.polygon([(345, 214), (345, 332), (396, 332)], red)
        d.polygon([(339, 247), (339, 332), (298, 332)], '#fff7df')
    lettering(d, (256, 83), title, 422, 68, '#fdf1d1', 'sans')
    lettering(d, (256, 443), caption, 446, 49, peak)
    return image


def paint(region, panels):
    assert len(panels) == 13
    atlas = Image.new('RGB', (2048, 2048))
    for i, image in enumerate(panels):
        if i in (3, 12):
            image = image.resize((1024, 256), Image.Resampling.LANCZOS)
            position = (0 if i == 3 else 1024, 768)
        else:
            position = (0, i*256) if i < 3 else (i%4*512, 1024 + (i-4)//4*512)
        atlas.paste(image, position)
    out = REGIONS / region / 'shopfronts.webp'
    atlas.resize((1024, 1024), Image.Resampling.LANCZOS).save(out, quality=91, method=6)
    print(region, out.stat().st_size)


cream, gold, green, red, teal, blue = '#fff2ce', '#dfa842', '#103f33', '#87282d', '#156678', '#16334c'
paint('ireland', [
    shop('T I G H   N A   T R Á', green, cream, gold), shop('Tae agus Cáca', teal, cream, cream, 'italic'),
    shop('L Ó I S T Í N', red, cream, gold), shop('C L O C H Á I N', '#684630', cream, gold),
    emblem('mug', 'TEACH TÁBHAIRNE', green, cream, gold), emblem('cup', 'TAE', teal, cream, gold),
    emblem('house', 'B & B', red, cream, gold), emblem('churn', 'BAINNE', green, cream, '#dda84d'),
    card('Fáilte', 'Stout', 'Anraith', 'Ceol anocht'), card('Tae', 'Scones', 'Císte', 'Caife'),
    poster('CORCA DHUIBHNE', 'Na Blascaodaí', '#37799b', '#39969d', blue, '#b14d29'),
    card('Clocháin', 'Fahan', 'Bealach isteach', ground='#714b35'), shop('F Á I L T E', red, cream, gold),
])
paint('bretagne', [
    shop('BOULANGERIE', red, cream, gold), shop('CRÊPERIE DU CAP', blue, cream, '#dda867'),
    shop('CIDRE FERMIER', '#415834', cream, gold), shop('LOCATION DE VÉLOS', teal, cream, cream, 'sans'),
    emblem('bread', 'PAIN', red, cream, gold), emblem('lighthouse', 'CRÊPERIE', blue, cream, gold),
    emblem('apple', 'CIDRE', '#415834', cream, '#d97246'), emblem('bike', 'VÉLOS', teal, cream, gold),
    card('Au fournil', 'Pain de campagne', 'Croissants', 'Kouign-amann'), card('Galettes', 'Complète', 'Beurre salé', 'Cidre brut'),
    poster('CAP FRÉHEL', 'Côte d’Émeraude', '#28789d', '#459ea8', blue, '#cd5833'),
    card('Du verger', 'Jus de pomme', 'Cidre doux', 'Cidre brut', ground='#374231'),
    shop('CHAMBRES D’HÔTES', '#255955', cream, cream),
])
paint('furka', [
    shop('CAFÉ  ·  RESTAURANT', red, cream, '#f1da9b'), shop('ALPKÄSE', '#712721', cream, gold),
    shop('DAMPFBAHN FURKA', '#1d4564', cream, cream, 'sans'), shop('SOUVENIRS', '#166579', cream, cream, 'sans'),
    emblem('cup', 'CAFÉ', red, cream, gold), emblem('churn', 'KÄSE', red, cream, gold),
    emblem('mountain', 'FURKA', blue, cream, '#de6d37'), emblem('house', 'ZIMMER', green, cream, gold),
    card('Gletsch', 'Billette', 'Realp', 'Oberwald', ground=blue),
    poster('FURKA', 'Dampfbahn', '#367998', '#426b5a', '#14334a', '#ac3030', True),
    poster('GLETSCH', 'Rhonegletscher', '#1f4d69', '#7696a2', '#345e60', '#c84923', True),
    card('Terrasse', 'Walliser Teller', 'Rösti', 'Apfelkuchen', ground='#233b35'),
    shop('GLETSCH', '#f4c51f', '#282c2d', '#c32924', 'sans'),
])
