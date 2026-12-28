"""Small-scale joinery, wares and handcarts for the three wine roads.

The shop displays take a 74 x 32 cm shelf. Fine work shares the house's
short viewing distance and its painted timber and leaf materials.
"""
import math

from kit import Model

PAINT = 'paintedWood@near:enamel'
OAK = 'paintedWood@near'
WARE = 'leaf@near'
GLAZE = 'leaf@near:glaze'
IRON = 'metal@near'


def handcart():
    """Two high wooden wheels, iron tyres and a prop under the shafts."""
    m = Model('handcart', seed=1752, ao=.65, reach=.85)
    # Bed 1.52 x .74, carrying surface at 72 cm, shafts to the right.
    m.box(OAK, (-.79, -.4, .61), (.79, .4, .717), 0x98603f)
    m.tube(IRON, [(-.12, -.565, .495), (-.12, .565, .495)], .047, 0x56493f, 8)
    for s in (-1, 1):
        m.beam(OAK, (-.74, .26 * s, .56), (1.87, .31 * s, .56), .084, .105, 0x835337)
        m.tube(OAK, [(1.835, .31 * s, .56), (2.062, .32 * s, .56)], [.045, .032], 0xc98d5c, 7)
        m.beam(OAK, (.51, .26 * s, .59), (.61, .26 * s, -.02), .072, .077, 0x684a2c)
        for u in (-.705, .705):
            m.box(OAK, (u - .038, .345 * s - .028, .69), (u + .038, .345 * s + .028, .955), 0x9a6e4a)
        for z in (.775, .889):
            m.box(PAINT, (-.779, .394 * s - .018, z - .048), (.779, .394 * s + .018, z + .048), 0xf6e4cd)
            m.box(PAINT, (.758 * s - .021, -.367, z - .048), (.758 * s + .021, .367, z + .048), 0xe9d8bf)
        with m.at(-.12, .50 * s, .495, tilt=math.pi / 2):
            m.lathe(IRON, [(.479, -.042), (.495, -.042), (.495, .042), (.479, .042)], 0x5c5246, 20)
            m.lathe(OAK, [(.479, -.038), (.424, -.038), (.424, .038), (.479, .038)], 0x865030, 20)
            for i in range(5):
                with m.at(turn=math.pi / 5 * i + .16):
                    m.box(PAINT, (-.43, -.016, -.017), (.43, .016, .017), 0xf5ebca)
            m.lathe(OAK, [(0, -.09), (.056, -.09), (.082, -.033), (.082, .033), (.056, .09), (0, .09)], 0xb68349, 8)
            m.tube(IRON, [(0, 0, -.108), (0, 0, .108)], .041, 0x574a34, 7)
    return m


def orchard():
    """Earthenware tub with a trained citrus or a flowering standard rose."""
    m = Model('orchard', seed=57, ao=.6, reach=.44)
    rand = m.random.uniform
    m.lathe(GLAZE, [(.17, -.08), (.21, .03), (.292, .418), (.32, .425), (.321, .49),
                    (.278, .495), (.272, .441)], [0x966b4e, 0xb68e6b, 0xfff0cc, 0xe7d2ab, 0xfff4df, 0xfef1d2, 0xb39c77], 12)
    m.lathe(WARE, [(.272, .452), (0, .443)], 0x473326, 12)
    m.tube(OAK, [(0, 0, .4), (.045, .01, .879), (-.02, .012, 1.24)], [.058, .042, .027], 0x604c32, 6)
    for i in range(13):
        theta = i * 2.4
        reach = .327 if i < 7 else .2 if i < 12 else 0
        x, y = reach * math.cos(theta), reach * math.sin(theta)
        z = (1.23 if i < 7 else 1.484 if i < 12 else 1.652) + rand(-.075, .095)
        if i < 7:
            m.tube(OAK, [(.032, 0, .884), (x, y, z)], [.029, .012], 0x594731, 4, caps=False)
        tone = m.random.choice((0x698241, 0x78984a, 0x6a8637, 0x5c772c, 0x758749))
        with m.at(x, y, z, turn=theta, tilt=rand(-.76, .93), scale=rand(.77, 1.1)):
            m.lathe(WARE, [(0, -.207), (.188, -.081), (.21, .067), (0, .213)],
                    [0x345022, 0x496325, tone, 0x98a75d], 5)
            if i < 12:
                with m.at(.209, -.068, -.009):
                    m.lathe('leaf@near:petal', [(0, -.081), (.067, -.023), (.061, .041), (0, .082)],
                            [0xdb9d78, 0xffe6c6, 0xfff0d7, 0xffffff], 6)
            # Paired leaves extend past the fruit, alternating above and below
            # the branch. Their folded midribs catch the low evening light.
            for j in range(9):
                with m.at(turn=j * 2.4, roll=rand(-.74, .66)):
                    with m.at(.086, 0, rand(-.047, .092)):
                        m.mesh(WARE, [(0, 0, 0), (rand(.192, .262), .036, .081), (.117, -.056, .087), (.096, .071, .072)],
                               [(0, 2, 1), (0, 1, 3)], [tone, 0x9dae63, 0x8eaa52, tone])
    return m


def pitchers():
    """A pair of slip-painted jugs and a stack of coloured bowls."""
    m = Model('pitchers', seed=43, ao=.57, reach=.18)
    for x, scale, turn in ((-.255, .76, -.4), (.214, 1, .34)):
        with m.at(x, 0, .003, turn=turn, scale=scale):
            m.lathe(GLAZE, [(.073, 0), (.119, .099), (.12, .158), (.07, .245),
                            (.073, .288), (.094, .315), (.082, .319), (.059, .267), (0, .211)], 0xf9eacc, 10)
            m.lathe(WARE, [(.121, .137), (.122, .16), (.104, .193)],
                    [0xffedb5, 0xe49e53, 0xf8d873], 10)
            m.tube(GLAZE, [(.055, 0, .269), (.148, 0, .258), (.178, 0, .188), (.115, 0, .132)],
                   [.021, .018, .017, .024], 0xe5dfb2, 5, caps=False)
            m.poly(WARE, [(-.08, .045, .31), (-.131, 0, .347), (-.089, -.037, .312), (-.067, 0, .281)], 0xffde9d)
    with m.at(-.046, -.052):
        m.lathe(GLAZE, [(.055, 0), (.114, .064), (.092, .081), (.119, .11), (.091, .124),
                        (.119, .164), (.105, .166), (.062, .113), (0, .111)], 0xfff0c1, 10)
        m.lathe(WARE, [(.118, .162), (.119, .17), (.104, .17)], 0xffe6a9, 10)
    return m


def breadbasket():
    """Leavened boules and a fan of scored baguettes in a wicker basket."""
    m = Model('breadbasket', seed=28, ao=.58, reach=.162)
    for x, y, r in ((-.228, -.016, .141), (.008, .016, .115), (-.11, 0, .117)):
        with m.at(x, y, 0.118 if x == -.11 else .012, scale=r, turn=x):
            m.lathe(WARE, [(.7, 0), (1, .31), (.88, .66), (.56, .818), (0, .874)],
                    [0xa75a23, 0xd89038, 0xe5993f, 0xfac978, 0xc1742b], 8)
            for u in (-.29, .29):
                m.tube(WARE, [(u, -.715, .697), (u, -.28, .84), (u, .515, .775)],
                       [.056, .104, .041], 0xf9dea4, 4, caps=False)
    with m.at(.219, .012, 0):
        m.lathe(OAK, [(.106, 0), (.142, .154), (.16, .179), (0, .163)], 0xbd833f, 9)
        for i in range(4):
            with m.at((i - 1.5) * .056, -.042 if i % 2 else .043, .156,
                      roll=(i - 1.4) * .261, tilt=.149 if i % 2 else -.177, scale=.88 if i == 2 else 1):
                m.lathe(WARE, [(.04, 0), (.046, .211), (.036, .282), (0, .31)], 0xe7a342, 6)
                for z in (.055, .143, .223):
                    m.tube(WARE, [(-.033, -.031, z), (.032, -.031, z + .036)], .009, 0xffdc98, 4, caps=False)
    return m

def espalier():
    """A single old vine tied to two wires, just under the first floor."""
    m = Model('espalier', seed=21, ao=.55, reach=.34)
    rand = m.random.uniform
    trunk = [(0, -.16, -.59), (-.087, -.177, .24), (.052, -.13, .862), (.112, -.164, 1.073),
             (-.062, -.209, 1.472), (.071, -.126, 2.118)]
    m.tube(OAK, trunk, [.109, .084, .081, .085, .064, .052], 0x67503c, 7)
    for z in (2.12, 2.582):
        for x in (-1.84, 1.84):
            m.tube(IRON, [(x, -.014, z), (x, -.232, z)], .025, 0x554539, 5)
        m.tube(IRON, [(-1.84, -.206, z), (1.84, -.206, z)], .012, 0x786549, 4)
    for s in (-1, 1):
        m.tube(OAK, [trunk[-1], (.234 * s, -.161, 2.27), (.526 * s, -.172, 2.33),
                     (1.32 * s, -.177, 2.23), (1.84 * s, -.231, 2.52)],
               [.054, .05, .039, .026, .016], 0x694634, 6)
    for i in range(-8, 9):
        x, y = i * .215, rand(-.312, -.196)
        z = 2.361 + .186 * math.sin(i * 2.496) + rand(-.019, .125)
        m.tube(OAK, [(x * .9, -.171, 2.302), (x, y, z + .119)], [.021, .01], 0x7d8238, 5, caps=False)
        with m.at(x, y, z, turn=rand(-1.14, 1.14), roll=rand(-.45, .461)):
            # Full centres and individual folded, lobed leaves at the edges.
            greens = [0x395523, 0x51702e, 0x6a8b33, 0x759639]
            c = m.random.choice(greens)
            m.lathe(WARE, [(0, -.229), (.282, -.112), (.23, .159), (0, .265)], c, 5)
            for k in range(6):
                with m.at(turn=k * 2.39, roll=rand(-1.2, 1.13), scale=rand(.76, 1.114)):
                    m.mesh(WARE, [(.121, 0, -.032), (.217, -.136, .072), (.279, -.076, .063), (.43, 0, .037),
                                  (.312, .059, .028), (.228, .128, .036), (.238, 0, .121)],
                           [(0, 1, 6), (1, 2, 6), (2, 3, 6), (3, 4, 6), (4, 5, 6), (5, 0, 6)],
                           m.random.choice(greens))
        if i % 3 == 1:
            with m.at(x - .041, y - .137, z - .209, roll=rand(-.37, .268)):
                m.tube(OAK, [(0, 0, 0), (0, .066, .118)], .017, 0x798339, 4)
                for k in range(4):
                    with m.at((-.045, .052, -.012, -.018)[k], -.036 if k == 2 else 0, -.072 * k):
                        m.lathe('leaf@near:grape', [(0, -.073), (.067, 0), (0, .094)],
                                [0x6f6170, 0xd7d8c6, 0xfff9f9], 5)
    return m
