"""Valdštejn on the sandstone spur. Metres, Z up.

The pilgrimage bridge has four spans, each cast from the same mould.
The piers extend through the sloping bank. Z = 0 is the path, so the
same parts can stand over the gully at different heights.
"""
import math

from kit import Model, arched, band, chimney


ASHLAR = 0xddd4c6
COPING = 0xf6f1dc
CHALK = 0xfffcf4
ROOF = 0xefab93
GLASS = 0x424848
LEAD = 0x524f49


def arch():
    m = Model('span', ground=False)
    spring, radius, half = -3.73, 2.95, 3.75
    arc = [(radius * -math.cos(i * math.pi / 12), spring + radius * math.sin(i * math.pi / 12)) for i in range(13)]
    solid = [(-half, -15), (-radius, -15), *arc, (radius, -15), (half, -15), (half, 0), (-half, 0)]
    with m.at(y=-1.85):
        m.extrude('stone', solid, 3.7, ASHLAR)
    for s in (-1, 1):
        with m.at(y=-1.85 * s, turn=0 if s > 0 else math.pi):
            # Ashlar arch ring, slightly proud keystone and the spring course.
            band(m, 'stone@yard', arched(0, -6.5, 2 * radius, spring + radius + 6.5, steps=12),
                 0.31, 0.061, COPING)
            m.extrude('stone@yard', [(-0.19, -0.84), (0.19, -0.84), (0.27, -0.37), (-0.27, -0.37)], -0.11, COPING)
            m.box('stone', (-half, -0.065, -0.2), (half, 0.43, 0.68), ASHLAR)
            m.box('stone', (-half, -0.14, 0.68), (half, 0.49, 0.82), COPING)
            m.box('stone@yard', (-half, -0.13, spring - 0.14), (-2.82, 0.32, spring + 0.1), COPING)
            m.box('stone@yard', (2.82, -0.13, spring - 0.14), (half, 0.32, spring + 0.1), COPING)
    return m


def patron():
    """Draped figure with a book and staff on a stepped sandstone plinth."""
    m = Model('patron', seed=84, ground=False, ao=0.56, reach=0.75)
    for w, a, b in [(0.51, 0, 0.27), (0.39, 0.27, 0.93), (0.48, 0.93, 1.08), (0.34, 1.08, 1.23)]:
        m.box('stone@yard', (-w, -w, a), (w, w, b), COPING)
    m.tube('stone@yard', [(0, 0, 1.23), (0, 0, 1.32), (0.09, 0.04, 1.92),
                          (-0.02, 0, 2.31), (-0.03, -0.03, 2.64), (-0.02, 0, 2.79)],
           [0.35, 0.37, 0.25, 0.23, 0.31, 0.16], COPING, 9)
    with m.at(-0.02, -0.09, 2.71, tilt=0.17):
        m.lathe('stone@yard', [(0.12, 0), (0.185, 0.21), (0.17, 0.36), (0.09, 0.42), (0, 0.44)], COPING, 8)
    for s in [-1, 1]:
        m.tube('stone@yard', [(s * 0.18, 0, 2.63), (s * 0.35, -0.12, 2.23),
                              (s * (0.41 if s > 0 else 0.16), -0.32, 2.44 + s * 0.11)],
               [0.17, 0.14, 0.086], COPING, 6)
    with m.at(-0.17, -0.3, 2.47, roll=-0.26):
        m.box('stone@yard', (-0.13, -0.056, -0.19), (0.13, 0.056, 0.19), ASHLAR)
    m.tube('stone@yard', [(0.26, -0.23, 1.18), (0.44, -0.34, 3.2)], 0.036, ASHLAR, 5)
    return m


def gate():
    m = Model('portal', ground=False, reach=3)
    opening = [(-1.6, -1.6), (-1.6, 2.2), (-1.29, 2.81), (-0.64, 3.52), (0, 3.96),
               (0.64, 3.52), (1.29, 2.81), (1.6, 2.2), (1.6, -1.6)]
    with m.at(y=-0.56):
        m.extrude('stone', [(-6.5, -1.6), *opening, (6.5, -1.6), (6.5, 4.93), (-6.5, 4.93)], 1.12, ASHLAR)
        band(m, 'stone@yard', list(reversed(opening)), 0.28, 0.085, COPING)
    for x in range(-6, 7, 2):
        m.box('stone', (x - 0.48, -0.56, 4.93), (x + 0.48, 0.56, 5.64), ASHLAR)
        m.box('stone@yard', (x - 0.52, -0.6, 5.64), (x + 0.52, 0.6, 5.77), COPING)
    for i in range(-6, 7):
        x = i * 0.225
        m.box('metal@yard', (x - 0.038, -0.15, 2.16), (x + 0.038, -0.064, 4.04 - abs(x) * 0.78), LEAD)
    m.box('metal@yard', (-1.69, -0.15, 2.16), (1.69, -0.04, 2.29), LEAD)
    return m


def windows(m, count, interval, z, h, width, gothic=False):
    for i in range(count):
        u = interval * (i - (count - 1) / 2)
        with m.at(x=u):
            top = width / 2 if gothic else 0.042
            shape = arched(0, z, width, h, top, steps=7 if gothic else 2)
            band(m, 'lime@yard', shape, 0.19, 0.115, 0xe7dcca, closed=True)
            m.extrude('lime', shape, 0.044, GLASS)
            m.box('lime@yard', (-0.035, -0.048, z), (0.035, 0, z + h), 0xbfb8ab)
            for t in (0.35, 0.72):
                m.box('lime@yard', (-width / 2, -0.043, z + h * t), (width / 2, 0, z + h * t + 0.057), 0xcac0ad)


def lodge():
    m = Model('lodge', reach=3, ground=False)
    m.box('stone', (-6.1, -4.1, -4.8), (6.1, 4.1, 0.47), ASHLAR)
    m.box('lime', (-6, -4, 0.47), (6, 4, 7.64), CHALK)
    for z in [3.7, 7.41]:
        m.box('lime', (-6.16, -4.16, z), (6.16, 4.16, z + 0.23), 0xf2e5d6)
    for s in (-1, 1):
        with m.at(y=-4.051 * s, turn=0 if s > 0 else math.pi):
            windows(m, 4, 2.76, 1.12, 2, 1.02, True)
            windows(m, 4, 2.76, 4.27, 2.39, 1.24, True)
        with m.at(x=6.051 * s, turn=math.pi / 2 * s):
            windows(m, 2, 3.47, 1.12, 2, 1.02, True)
            windows(m, 2, 3.47, 4.27, 2.39, 1.24, True)
    m.hip_roof('tiles', -6, 6, -4, 4, 7.64, 3.89, 0xf8c3a9)
    chimney(m, 1.26, 0, 10.77, 2.06, color=CHALK)
    return m


def chapel():
    # The projecting octagon of St John Nepomuk and the small open belfry
    # over the straight end of the nave share one broken red roof line.
    m = Model('chapel', ground=False, reach=3.5)
    start = math.pi / 8
    for z, top, r, color, key in [(-6, 0.52, 6.56, ASHLAR, 'stone'), (0.52, 9.02, 6.4, CHALK, 'lime'),
                                 (8.76, 9.16, 6.61, 0xeee9dd, 'lime')]:
        m.lathe(key, [(r, z), (r, top)], color, sides=8, start=start)
    for i in range(8):
        if i in (0, 1, 7):
            continue
        a = i * math.pi / 4
        with m.at(5.96 * math.cos(a), 5.96 * math.sin(a), turn=a + math.pi / 2):
            windows(m, 2 if i == 4 else 1, 2.34, 3.21, 3.21, 1.28)
            for u in [-2.03, 2.03]:
                m.box('lime', (u - 0.21, -0.18, 0.52), (u + 0.21, 0.09, 8.76), 0xf5ebd9)
    m.lathe('tiles', [(6.99, 9), (6.99, 9.22), (5.74, 11.41), (5.95, 11.49), (5.93, 11.67), (1.24, 14.5), (0, 14.56)],
            ROOF, sides=8, start=start)
    m.box('stone', (2.5, -4.41, -5.2), (12, 4.41, 0.52), ASHLAR)
    m.box('lime', (2.5, -4.34, 0.52), (12, 4.34, 9.03), CHALK)
    m.box('lime', (2.5, -4.54, 8.75), (12.22, 4.54, 9.11), 0xf4eee1)
    for s in (-1, 1):
        with m.at(8.81, -4.39 * s, turn=0 if s > 0 else math.pi):
            windows(m, 2, 3.36, 3.21, 3.2, 1.35)
    with m.at(12.05, 0, turn=math.pi / 2):
        windows(m, 2, 3.38, 3.21, 3.2, 1.35)
    m.hip_roof('tiles', 0, 12, -4.34, 4.34, 9.05, 5.0, ROOF)
    with m.at(x=7.65):
        m.lathe('metal', [(1.13, 12.57), (1, 14.6), (1.11, 14.73), (0, 14.73)], LEAD, sides=8)
        m.lathe('metal', [(0.28, 14.9), (0.39, 15.18), (0.25, 15.66), (0, 15.82)], 0x806950, sides=8)
        for i in range(8):
            with m.at(turn=i * math.pi / 4):
                m.box('metal', (0.73, -0.072, 14.7), (0.88, 0.072, 16.19), LEAD)
        m.lathe('metal', [(0, 16.12), (1.27, 16.12), (1.27, 16.32), (0.83, 16.87), (0.12, 19.48),
                          (0.2, 19.68), (0, 19.89)], 0x797675, sides=8)
        m.box('metal', (-0.068, -0.068, 19.59), (0.068, 0.068, 21.04), 0xd7b775)
        m.box('metal', (-0.47, -0.068, 20.48), (0.47, 0.068, 20.6), 0xd7b775)
    return m


def arboretum():
    """The small Swiss-style pavilion on the red trail through Bukovina."""
    m = Model('arboretum', seed=84, reach=1.8)
    wood, trim, sash, cladding = 0x8c4e31, 0xffe6aa, 0x9b3924, 0xf3c879
    # Plinth, timber shell, porch and three sandstone treads.
    m.box('rubble', (-3.03, -3.86, -1.7), (3.03, 3.84, 0.1), ASHLAR)
    m.box('paintedWood', (-3.04, -3.94, 0.1), (3.04, 3.88, 0.29), wood)
    for i in range(3):
        m.box('stone@near', (-1.18, -4.25 - i * .31, -.96), (1.18, -3.88 - i * .31, .19 - i * .16), ASHLAR)
    with m.at(y=-2.08):
        m.extrude('paintedWood', [(-3, .29), (3, .29), (3, 3.44), (0, 5.32), (-3, 3.44)], 5.9, cladding)
        m.box('paintedWood@yard', (-.76, -.074, .29), (.76, 0, 2.69), wood)
        for x in (-.34, .34):
            with m.at(x, -.1):
                m.box('paintedWood@near', (-.31, -.035, .31), (.31, .04, 2.61), 0x435f47)
                m.box('lime@near', (-.244, -.082, 1.21), (.244, -.044, 2.46), 0x394244)
                m.box('paintedWood@near', (-.032, -.1, 1.2), (.032, -.08, 2.47), trim)
                m.box('paintedWood@near', (-.25, -.1, 1.76), (.25, -.08, 1.82), trim)
    # Light zinc standing-seam roof, dark underside and exposed bargeboards.
    with m.at(turn=math.pi / 2):
        m.gable_roof('metal', -3.95, 3.82, -3, 3, 3.55, 1.88, 0xa2b4bc, .56, .38, .11, wood, .072)
    for s in (-1, 1):
        for i in range(15):
            y = -4.08 + i * .575
            m.beam('metal@near', (0, y, 5.437), (s * 3.54, y, 3.219), .024, .058, 0x808f95)
        for y in (-4.31, 4.18):
            m.beam('paintedWood@yard', (0, y, 5.31), (s * 3.62, y, 3.04), .19, .23, wood)
            m.beam('paintedWood@yard', (0, y, 5.29), (s * 3.62, y, 3.02), .21, .061, trim)
        # Exposed rafters and posts, and the crossed braces under the gable.
        for y in [-3.77, -2.04, 3.78]:
            with m.at(2.89 * s, y):
                m.box('paintedWood@yard', (-.126, -.126, .26), (.126, .126, 3.46), wood)
                for z in (.38, 1.14, 2.79, 3.15):
                    m.box('paintedWood@near', (-.166, -.166, z), (.166, .166, z + .11), trim)
        m.beam('paintedWood@yard', (s * 2.9, -3.78, 2.15), (s * 1.98, -3.78, 3.29), .12, .14, wood)
        m.beam('paintedWood@yard', (s * 1.64, -3.84, 3.32), (-.78 * s, -3.84, 4.74), .136, .14, wood)
        for y in [-3.84, -3.08, -2.23, -1.4, -.58, .25, 1.08, 1.9, 2.73, 3.55]:
            m.beam('paintedWood@near', (s * 2.81, y, 3.47), (s * 3.52, y, 3.02), .105, .12, wood)
        with m.at(s * 2.9, -2.91):
            for h in (.48, 1.24):
                m.box('paintedWood@yard', (-.09, -.88, h), (.09, .88, h + .11), wood)
            for i in range(-4, 5):
                m.box('paintedWood@near', (-.05, i * .168 - .044, .53), (.05, i * .168 + .044, 1.25), cladding)
    m.box('paintedWood@yard', (-3.35, -3.96, 3.18), (3.35, -3.71, 3.38), wood)
    m.box('paintedWood@yard', (-.11, -4.06, 3.02), (.11, -3.81, 5.22), wood)
    # Narrow paired casements with a red surround, cream mullions and sills.
    for x, y, angle, bays in [(3.01, .87, math.pi / 2, [-1.76, 0, 1.76]),
                              (-3.01, .87, -math.pi / 2, [-1.76, 0, 1.76]),
                              (0, -2.09, 0, [-1.83, 1.83]), (0, 3.83, math.pi, [-1.53, 1.53])]:
        with m.at(x, y, turn=angle):
            for z in (.35, .59, 2.85, 3.06):
                m.box('paintedWood@yard', (-2.96, -.055, z), (2.96, .026, z + .09), wood)
            for u in bays:
                with m.at(x=u):
                    m.box('paintedWood@yard', (-.61, -.11, 1.02), (.61, .016, 2.72), sash)
                    m.box('lime@yard', (-.51, -.132, 1.12), (.51, -.11, 2.59), 0x424e4b)
                    m.box('paintedWood@near', (-.039, -.162, 1.09), (.039, -.125, 2.63), trim)
                    for h in (1.55, 2.06):
                        m.box('paintedWood@near', (-.51, -.173, h), (.51, -.122, h + .051), trim)
                    m.box('paintedWood@yard', (-.72, -.23, .96), (.72, .024, 1.06), trim)
                    m.box('paintedWood@yard', (-.69, -.17, 2.72), (.69, 0, 2.8), trim)
    # Round vent over the visitor entrance.
    with m.at(0, -2.12, 4.03, tilt=math.pi / 2):
        m.lathe('paintedWood@near', [(.41, 0), (.41, .12), (.34, .12), (.34, .036), (0, .036)],
                [wood, wood, trim, wood, wood], 14)
    return m


def barrow():
    """Pressed steel tray, bent handles, rubber tyre and a load of split kindling."""
    m = Model('barrow', reach=.6)
    dark, paint = 0x46423a, 'cloth@near:enamel'
    with m.at(-.5, 0, .185, tilt=math.pi / 2):
        m.lathe('cloth@near', [(.098, -.035), (.16, -.049), (.184, -.029),
                               (.184, .029), (.16, .049), (.098, .035)], 0x332e2b, 14)
        m.lathe(paint, [(0, -.076), (.06, -.037), (.107, -.044), (.107, .044),
                        (.06, .037), (0, .076)], 0xe7d9bb, 12)
    for s in (-1, 1):
        m.tube(paint, [(-.51, s*.078, .184), (-.34, s*.14, .29), (.23, s*.16, .3),
                       (.69, s*.21, .53), (1.02, s*.24, .61)], .021, 0xf3ebdb, 6)
        m.tube('cloth@near', [(.83, s*.222, .567), (1.04, s*.242, .617)], .027, dark, 6)
        m.tube('cloth@near', [(-.1, s*.15, .31), (.09, s*.172, .015), (.225, s*.175, .015),
                              (.316, s*.17, .35)], .016, dark, 5)
    tray = []
    for lo, hi, w, h in [(-.34, .28, .175, .31), (-.65, .438, .295, .652), (-.65, .438, .301, .675)]:
        tray += [(lo+.068, -w, h), (hi-.045, -w, h), (hi, .05-w, h), (hi, w-.05, h),
                 (hi-.045, w, h), (lo+.068, w, h), (lo, w-.063, h), (lo, .063-w, h)]
    m.mesh(paint, tray, [(j+i, j+(i+1)%8, j+8+(i+1)%8, j+8+i)
                         for j in (0, 8) for i in range(8)] + [tuple(range(8))],
           [0x9d998e]*8 + [0xedece3]*8 + [0xffffea]*8)
    for k in range(4):
        for i in range(4-k):
            y, z = (i - 1.5 + .5*k) * .126, .495 + .102*k
            m.tube('cloth@near', [(-.37, y, z), (.27, y+.027, z+.04)], [.063, .056],
                   [0x74513b, 0xc89257], 5)
    return m


def orchard_crate():
    m = Model('apples', reach=.33)
    timber = 'cloth@near'
    for x in (-.26, .26):
        for y in (-.155, .155):
            m.box(timber, (x-.019, y-.018, 0), (x+.019, y+.018, .264), 0xcca076)
        for i in range(3):
            m.box(timber, (x-.009, -.18, i*.083), (x+.009, .18, i*.083+.068), 0xd7b690)
    for y in (-.176, .176):
        for i in range(3):
            m.box(timber, (-.275, y-.009, i*.085), (.275, y+.009, i*.085+.067), 0xcaa776)
    m.box(timber, (-.258, -.158, .016), (.258, .158, .198), 0x906546)
    for i in range(5):
        for j in range(3):
            with m.at((i-2)*.092, (j-1)*.095, .218 + .025*m.random.random(), roll=.14*i):
                m.lathe('cloth@near:fruit', [(.032, -.032), (.046, .003), (.037, .033), (0, .031)],
                        [0x9c7042, 0xffd69a, 0xffffea, 0xb38449], 5)
    return m


def churn():
    m = Model('churn', reach=.46)
    drum = [(.167, 0), (.17, .042), (.162, .061), (.162, .448), (.103, .538),
            (.103, .594), (.124, .608), (.124, .627), (.11, .638), (0, .638)]
    m.lathe('metal@near', drum, [0x696b62, 0xb6b8ad, 0x808179, 0xbab9ad, 0xd3cfc6,
                                0x989891, 0xc6c8c0, 0x85887e, 0xcdcabe, 0xc6c6bf], 12)
    for s in (-1, 1):
        m.tube('metal@near', [(s*.142, 0, .411), (s*.225, 0, .426),
                              (s*.21, 0, .507), (s*.108, 0, .513)], .012, 0x888a83, 5)
    m.tube('cloth@near', [(-.052, 0, .63), (-.052, 0, .673), (.052, 0, .673),
                          (.052, 0, .63)], .012, 0x635043, 6)
    return m


def sheets():
    """A sagging clothesline, with a folded edge and a hem loose in the wind."""
    m = Model('sheets', reach=.36)
    for x in (-1.52, 1.52):
        m.tube('cloth@near', [(x, 0, -.26), (x, 0, 2.08)], .028, 0x6d7767, 6)

    def line(x):
        return 1.88 + .051*x*x
    m.tube('cloth@near', [(i*.152, 0, line(i*.152)) for i in range(-10, 11)], .006, 0xeae3d8, 3)
    for j, (x, w, length, tint) in enumerate([(-1.39, .52, .66, 0xffffff), (-.75, 1.14, 1.28, 0xfffdf2),
                                                (.46, .386, .84, 0x576a89), (.94, .42, .53, 0xf1deaf)]):
        verts, colors = [], []
        for k, t in enumerate([-.06, 0, .41, .83, .91, .95, 1]):
            for i in range(9):
                u = x+w*i/8
                y = .023 if not k else t*(.16+.098*math.sin(13*u+2*t)) + .014*math.cos(27*u)
                verts.append((u+t*t*.19, y, line(u)-length*abs(t)+.032*t*math.sin(i*3+.4*j)))
                colors.append(0x9aaca9 if j == 1 and k in (4, 5) else tint)
        m.mesh('cloth@near:linen' if j else 'cloth@near:colour', verts,
               [(i, i+9, i+10, i+1) for i in range(54) if i%9 != 8], colors)
        for u in (x+.041, x+w-.041):
            m.box('cloth@near', (u-.012, -.034, line(u)-.042), (u+.012, .008, line(u)+.054), 0xc89562)
    return m


MODELS = [arch, patron, gate, lodge, chapel, arboretum, barrow, orchard_crate, churn, sheets]
