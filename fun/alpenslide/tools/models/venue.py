"""What stands beside the run: data/venue.glb.

    python -I tools/models/venue.py [--preview DIR]

The start house, the finish gantry, a crowd barrier, a television camera on
its tripod and a loudspeaker mast. Timber and boxes are bevelled in Blender so
their edges catch the light; bars are bent tubes. Each point carries its
colour (_COLOR) and how shut in it is (_AO); js/village.js stands them up.
Metres, +y up, +z down the run, the ground at y = 0.
"""
import math, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).parent))   # for python -I, which leaves it out
import kit

V = np.array
LARCH, DARK, OLD = (0.36, 0.20, 0.09), (0.17, 0.095, 0.045), (0.30, 0.25, 0.20)
SNOW, STEEL, ALU, BLACK, RED = (0.85, 0.88, 0.92), (0.45, 0.47, 0.50), (0.62, 0.64, 0.66), (0.02, 0.02, 0.022), (0.55, 0.03, 0.04)


class Model:
    def __init__(self):
        self.boxes, self.smooth = {}, []          # boxes by colour, to bevel together; finished (v, n, f, colour)

    def box(self, centre, half, colour, turn=None):
        corners = V([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]) * half
        v = (corners @ turn.T if turn is not None else corners) + centre
        self.boxes.setdefault(colour, []).append(v)

    def beam(self, a, b, wide, deep, colour):
        """A squared timber from a to b; deep is its size up and down (or, when it stands, along z)."""
        a, b = V(a, float), V(b, float)
        along = (b - a) / np.linalg.norm(b - a)
        side = np.cross(along, (0, 1, 0) if abs(along[1]) < 0.95 else (0, 0, 1))
        side /= np.linalg.norm(side)
        turn = np.stack([side, along, np.cross(side, along)], 1)
        self.box((a + b) / 2, (wide / 2, np.linalg.norm(b - a) / 2, deep / 2), colour, turn)

    def add(self, part, colour):
        self.smooth.append((*part, np.tile(colour, (len(part[0]), 1)).astype('f4')))

    def tube(self, path, radius, colour, sides=8, round_ends=False):
        self.add(kit.tube(path, radius, sides, round_ends), colour)

    def node(self, bevel=0.012):
        faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
        parts = list(self.smooth)
        for colour, boxes in self.boxes.items():
            v = np.concatenate(boxes)
            ob = kit.add('boxes', v, [tuple(i + 8 * k for i in f) for k in range(len(boxes)) for f in faces], smooth=True)
            kit.apply(ob, 'BEVEL', width=bevel, segments=1, limit_method='ANGLE')
            bv, bn, bf, _ = kit.arrays(ob, sharp=35)
            kit.bpy.data.objects.remove(ob)
            parts.append((bv, bn, bf, np.tile(colour, (len(bv), 1)).astype('f4')))
        ao = kit.occlusion([p[:3] for p in parts], reach=1.2, rays=24)
        v, n, f = kit.merge(*[p[:3] for p in parts])
        return {'POSITION': v, 'NORMAL': n, 'index': f, '_COLOR': np.concatenate([p[3] for p in parts]), '_AO': np.concatenate(ao)}


def start_house():
    """An open larch shelter over the start: four posts, a pitched roof under snow, and the board the sliders push off."""
    m = Model()
    wide, back, front, eave, ridge = 3.5, -4.2, 2.4, 3.15, 4.45
    mid = (back + front) / 2
    for x in (-wide, wide):
        for z in (back, front):
            m.beam((x, -1.0, z), (x, eave, z), 0.24, 0.24, LARCH)
            m.box((x, 0.06, z), (0.19, 0.06, 0.19), STEEL)                                       # the shoe the post stands in
            for dz in (-1, 1):                                                                   # knee braces
                if back < z + dz * 0.9 < front:
                    m.beam((x, eave - 0.95, z), (x, eave - 0.05, z + dz * 0.9), 0.13, 0.13, LARCH)
            m.beam((x, eave - 0.95, z), (x - np.sign(x) * 0.9, eave - 0.05, z), 0.13, 0.13, LARCH)
        m.beam((x, eave + 0.12, back - 0.6), (x, eave + 0.12, front + 0.6), 0.22, 0.26, LARCH)    # the plates the rafters sit on
    for z in (back, mid, front):
        m.beam((-wide - 0.5, eave - 0.14, z), (wide + 0.5, eave - 0.14, z), 0.20, 0.26, LARCH)    # tie beams
    m.beam((-wide - 0.7, ridge - 0.08, mid), (wide + 0.7, ridge - 0.08, mid), 0.18, 0.24, LARCH)  # the ridge
    for x in (-wide, wide):                                                                       # king posts in the gables
        m.beam((x, eave, mid), (x, ridge - 0.1, mid), 0.16, 0.16, LARCH)
    reach = wide + 0.75
    for x in np.linspace(-reach + 0.1, reach - 0.1, 9):
        for end in (back - 0.75, front + 0.75):
            m.beam((x, ridge + 0.06, mid), (x, eave + 0.16 - 0.75 * (ridge - eave) / (front - mid), end), 0.10, 0.16, LARCH)
    # the roof boards, and the snow that has lain on them all winter
    fall = (ridge - eave) / (front - mid)
    for side in (-1, 1):
        low = mid + side * (front - mid + 0.80)
        m.beam((0, ridge + 0.17, mid), (0, ridge + 0.17 - fall * (front - mid + 0.80), low), 2 * reach + 0.2, 0.05, DARK)
    xs = kit.curve([(-reach - 0.18, 0, 0), (-reach - 0.05, 0, 0), (-reach * 0.5, 0, 0), (0, 0, 0), (reach * 0.5, 0, 0), (reach + 0.05, 0, 0), (reach + 0.18, 0, 0)], 4)[:, 0]
    rings = []
    for x in xs:
        edge = min(1.0, max(0.0, reach + 0.2 - abs(x)) / 0.22)                                           # rounded off at the gable ends
        lump = 0.03 * math.sin(x * 1.7) + 0.02 * math.sin(x * 4.1 + 1)
        ring = []
        for t in np.linspace(-1, 1, 15):                                                         # over the top
            z = mid + t * (front - mid + 0.88)
            thick = (0.26 + lump) * edge ** 0.5 * (1 - 0.55 * abs(t) ** 6) + 0.02
            ring.append((x, ridge + 0.20 - fall * abs(z - mid) + thick + 0.05 * (1 - abs(t)) ** 2, z + 0.04 * np.sign(t) * abs(t) ** 6))
        for t in np.linspace(1, -1, 7):                                                          # back along the boards
            z = mid + t * (front - mid + 0.84)
            ring.append((x, ridge + 0.19 - fall * abs(z - mid), z))
        rings.append(ring)
    m.add(kit.loft(V(rings)), SNOW)
    # the start block, and the rails either side
    m.box((0, 0.045, -0.55), (0.75, 0.045, 0.16), OLD)
    for x in (-wide, wide):
        for y in (0.55, 1.05):
            m.beam((x, y, back), (x, y, front), 0.06, 0.12, LARCH)
    return m.node()


def truss(m, a, b, size=0.36, bay=0.45):
    """A square lattice girder from a to b: four chords and a zigzag on every face."""
    a, b = V(a, float), V(b, float)
    along = (b - a) / np.linalg.norm(b - a)
    u = np.cross(along, (0, 0, 1) if abs(along[2]) < 0.9 else (1, 0, 0))
    u /= np.linalg.norm(u)
    w = np.cross(along, u)
    corners = [(su * u + sw * w) * size / 2 for su, sw in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    for c in corners:
        m.tube([a + c, b + c], 0.025, ALU, sides=6)
    bays = max(1, round(np.linalg.norm(b - a) / bay))
    for k in range(bays + 1):
        at = a + (b - a) * k / bays
        for i in range(4):
            m.tube([at + corners[i], at + corners[(i + 1) % 4]], 0.011, ALU, sides=4)
            if k < bays:
                nxt = a + (b - a) * (k + 1) / bays
                m.tube([at + corners[(i + k) % 4], nxt + corners[(i + k + 1) % 4]], 0.011, ALU, sides=4)


def finish_gantry():
    m = Model()
    wide, high = 4.6, 5.4
    for x in (-wide, wide):
        truss(m, (x, 0.05, 0), (x, high, 0))
        m.box((x, 0.03, 0), (0.45, 0.03, 0.45), STEEL)
        m.box((x, 0.16, 0.0), (0.38, 0.10, 0.38), BLACK)                       # ballast
    truss(m, (-wide - 0.18, high, 0), (wide + 0.18, high, 0))
    # the clock housing under the beam, and the light beam's posts either side of the ice
    m.box((0, high - 0.72, 0), (1.55, 0.42, 0.13), BLACK)
    for x in (-0.9, 0.9):
        m.tube([(x, high - 0.18, 0), (x, high - 0.32, 0)], 0.012, STEEL, sides=5)
    for x in (-2.3, 2.3):
        m.tube([(x, -0.3, 0), (x, 0.55, 0)], 0.03, STEEL, sides=6)
        m.box((x, 0.58, 0), (0.06, 0.05, 0.05), BLACK)
    return m.node(bevel=0.006)


def barrier():
    """One length of crowd barrier: a galvanised frame on two feet."""
    m = Model()
    long, high = 2.3, 1.08
    frame = kit.curve([(0, 0.16, 0), (0, high - 0.06, 0), (0.06, high, 0), (long - 0.06, high, 0), (long, high - 0.06, 0), (long, 0.16, 0)], 3)
    m.tube(frame, 0.019, STEEL, sides=6)
    m.tube([(0, 0.20, 0), (long, 0.20, 0)], 0.016, STEEL, sides=5)
    for x in np.linspace(0.14, long - 0.14, 15):
        m.tube([(x, 0.20, 0), (x, high, 0)], 0.007, STEEL, sides=4)
    for x in (0.0, long):
        m.tube(kit.curve([(x, 0.01, -0.30), (x, 0.03, -0.24), (x, 0.17, 0), (x, 0.03, 0.24), (x, 0.01, 0.30)], 2), 0.017, STEEL, sides=4)
    return m.node()


def camera():
    """A broadcast camera on a tripod, on its little timber platform."""
    m = Model()
    m.box((0, 0.20, 0), (0.75, 0.04, 0.75), OLD)
    for x in (-0.65, 0.65):
        for z in (-0.65, 0.65):
            m.beam((x, -0.5, z), (x, 0.18, z), 0.09, 0.09, OLD)
    top = V([0, 1.52, 0])
    for a in (math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6):
        foot = V([0.50 * math.cos(a), 0.25, 0.50 * math.sin(a)])
        m.tube([foot, top - [0, 0.06, 0] + (foot - top) * 0.03], [0.016, 0.022], BLACK, sides=6, round_ends=True)
        m.tube([foot * [0.45, 0, 0.45] + [0, 0.62, 0], (0, 0.62, 0)], 0.008, BLACK, sides=4)
    m.tube([top - [0, 0.08, 0], top + [0, 0.05, 0]], 0.055, BLACK, sides=10)                                # the head
    m.tube([top + [0.03, 0.02, -0.02], top + [0.10, -0.16, -0.62]], 0.010, BLACK, sides=5, round_ends=True)      # the pan bar
    m.box(top + [0, 0.19, -0.06], (0.105, 0.125, 0.27), (0.05, 0.05, 0.055))                                # the body
    m.tube([top + [0, 0.19, 0.20], top + [0, 0.19, 0.44]], [0.070, 0.082], BLACK, sides=12)                 # the lens
    m.box(top + [0, 0.19, 0.50], (0.115, 0.095, 0.06), BLACK)                                               # its hood
    m.box(top + [0, 0.36, -0.22], (0.085, 0.045, 0.06), BLACK)                                              # the viewfinder
    m.tube([top + [0, 0.32, -0.02], top + [0, 0.345, 0.02], top + [0, 0.345, 0.16], top + [0, 0.32, 0.20]], 0.010, BLACK, sides=5)
    m.box(top + [0, 0.19, -0.345], (0.09, 0.10, 0.02), RED)                                                 # the battery
    return m.node(bevel=0.008)


def speaker():
    """A mast with two horn loudspeakers."""
    m = Model()
    m.tube([(0, -1.0, 0), (0, 6.2, 0)], [0.09, 0.065], OLD, sides=8)
    m.beam((-0.45, 5.8, 0), (0.45, 5.8, 0), 0.06, 0.06, STEEL)
    for side in (-1, 1):
        at = V([0.38 * side, 5.8, 0])
        way = V([0.75 * side, -0.32, 0.58])
        way = way / np.linalg.norm(way)
        path = [at + way * d for d in (0.0, 0.10, 0.22, 0.34, 0.42)]
        m.tube(path, [0.045, 0.05, 0.085, 0.16, 0.215], (0.55, 0.56, 0.55), sides=12)
    return m.node()


def build(out, preview=None):
    kit.fresh()
    nodes = {'start': start_house(), 'finish': finish_gantry(), 'barrier': barrier(), 'camera': camera(), 'speaker': speaker()}
    kit.write_glb(out, nodes)
    if preview:
        show = lambda name, shift=(0, 0, 0): (nodes[name]['POSITION'] + shift, nodes[name]['NORMAL'], nodes[name]['index'], nodes[name]['_COLOR'] * nodes[name]['_AO'][:, None])
        kit.preview(f'{preview}/start.png', [show('start')], eye=(7.5, 3.2, -11), look=(0, 2.2, -0.5), size=(1200, 800), lens=35)
        kit.preview(f'{preview}/finish.png', [show('finish'), show('barrier', (5.5, 0, 3)), show('camera', (-2, 0, 4)), show('speaker', (2.5, 0, 4))],
                    eye=(3, 2.6, 13), look=(0.5, 2.2, 0), size=(1200, 800), lens=35)
        kit.preview(f'{preview}/camera.png', [show('camera'), show('barrier', (1.2, 0, 0.5))], eye=(2.2, 1.9, 2.6), look=(0.4, 1.0, 0), size=(1000, 800), lens=45)


if __name__ == '__main__':
    args = sys.argv[1:]
    show = args[args.index('--preview') + 1] if '--preview' in args else None
    build(Path(__file__).resolve().parent.parent.parent / 'data/venue.glb', show)
