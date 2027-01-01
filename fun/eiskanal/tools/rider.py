"""The slider, the helmet and the sled, grown from signed distance fields.

Writes ../data/rider.glb, and the spectators in three poses to
../data/crowd.glb: plain glTF that fun/alpen/js/glb.js reads. The
slider stands in a rest pose facing +z, with _BONE and _WEIGHT (two of each to
a vertex) for the skeleton in js/rider.js, whose joints are JOINTS below.
"""
import json, struct
from pathlib import Path
import numpy as np
import fast_simplification
from skimage.measure import marching_cubes

V = np.array
# name: (joint, tip, bones it may share skin with)
JOINTS = {
    'pelvis': ((0, .95, 0), (0, 1.04, 0)), 'chest': ((0, 1.12, -.01), (0, 1.42, -.01)), 'head': ((0, 1.50, 0), (0, 1.72, .02)),
    'armL': ((.185, 1.415, -.02), (.335, 1.165, -.02)), 'foreL': ((.335, 1.165, -.02), (.47, .925, .01)),
    'armR': ((-.185, 1.415, -.02), (-.335, 1.165, -.02)), 'foreR': ((-.335, 1.165, -.02), (-.47, .925, .01)),
    'thighL': ((.095, .91, 0), (.11, .50, .012)), 'shinL': ((.11, .50, .012), (.115, .09, -.02)), 'footL': ((.115, .09, -.02), (.125, .035, .15)),
    'thighR': ((-.095, .91, 0), (-.11, .50, .012)), 'shinR': ((-.11, .50, .012), (-.115, .09, -.02)), 'footR': ((-.115, .09, -.02), (-.125, .035, .15)),
}
ORDER = list(JOINTS)
SHARE = {'pelvis': 'chest thighL thighR', 'chest': 'pelvis head armL armR', 'head': 'chest', 'armL': 'chest foreL', 'foreL': 'armL',
         'armR': 'chest foreR', 'foreR': 'armR', 'thighL': 'pelvis shinL', 'shinL': 'thighL footL', 'footL': 'shinL',
         'thighR': 'pelvis shinR', 'shinR': 'thighR footR', 'footR': 'shinR'}


def cone(p, a, b, ra, rb):
    a, b = V(a, float), V(b, float)
    d = b - a
    t = np.clip(((p - a) @ d) / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * d, axis=1) - (ra + (rb - ra) * t)


def egg(p, c, r):
    q = (p - V(c)) / V(r)
    k = np.linalg.norm(q, axis=1)
    return (k - 1) * min(r) * np.clip(k, .6, 1.4) ** -.3


def box(p, c, h, r):
    q = np.abs(p - V(c)) - (V(h) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r


def join(k, *ds):
    out = ds[0]
    for d in ds[1:]:
        h = np.clip(.5 + .5 * (out - d) / k, 0, 1)
        out = out + (d - out) * h - k * h * (1 - h)
    return out


def body(p):
    mirror = p.copy(); mirror[:, 0] = np.abs(mirror[:, 0])
    m = mirror
    torso = join(.05,
        egg(p, (0, 1.30, -.012), (.165, .20, .112)),                 # rib cage
        egg(m, (.085, 1.345, .050), (.095, .085, .055)),             # chest
        egg(m, (.095, 1.34, -.075), (.085, .13, .05)),               # shoulder blades
        egg(p, (0, 1.08, 0), (.128, .17, .092)),                     # waist
        egg(p, (0, .955, -.005), (.150, .105, .105)),                # hips
        egg(m, (.072, .925, -.065), (.082, .095, .075)))             # seat
    shoulder = egg(m, (.198, 1.415, -.018), (.068, .066, .066))
    arm = join(.022, cone(m, (.20, 1.40, -.02), (.335, 1.165, -.02), .054, .040),
               egg(m, (.262, 1.305, .008), (.045, .075, .042)),
               cone(m, (.335, 1.165, -.02), (.455, .955, .005), .043, .028),
               egg(m, (.372, 1.10, -.008), (.042, .070, .041)))
    hand = join(.015, egg(m, (.487, .897, .012), (.030, .052, .040)), cone(m, (.495, .875, .012), (.515, .815, .03), .020, .015),
                cone(m, (.478, .905, .035), (.478, .865, .070), .014, .011))
    neck = cone(p, (0, 1.43, -.01), (0, 1.56, .005), .062, .056)
    traps = cone(m, (.02, 1.49, -.025), (.15, 1.425, -.025), .048, .045)
    leg = join(.03, cone(m, (.095, .90, .0), (.110, .52, .012), .088, .054),
               egg(m, (.104, .74, .030), (.076, .17, .070)),
               egg(m, (.100, .72, -.035), (.066, .16, .052)),
               egg(m, (.110, .50, .020), (.053, .060, .055)),
               cone(m, (.110, .49, .008), (.115, .11, -.022), .050, .034),
               egg(m, (.113, .36, -.035), (.050, .115, .050)))
    shoe = join(.02, egg(m, (.116, .085, -.022), (.043, .075, .050)), egg(m, (.121, .040, .060), (.045, .040, .125)), egg(m, (.117, .042, -.045), (.037, .042, .045)))
    out = join(.045, torso, shoulder, traps, neck)
    out = join(.030, out, arm)
    out = join(.045, out, leg)
    return join(.012, out, hand, shoe)


def helmet(p):
    shell = join(.03, egg(p, (0, .125, -.018), (.122, .140, .150)), egg(p, (0, .060, .055), (.088, .072, .095)))
    cut = egg(p, (0, .115, .135), (.098, .052, .062))
    shell = np.maximum(shell, -(cut + .002))
    return shell


def visor(p):
    outer = egg(p, (0, .122, -.012), (.1235, .1415, .1525))
    band = np.maximum(np.abs(p[:, 1] - .118) - .052, .015 - p[:, 2])
    return np.maximum(np.maximum(outer, -(outer + .006)), band)


def chin(p):
    return join(.008, cone(p, (-.050, .020, .118), (.050, .020, .118), .014, .014), cone(p, (0, .020, .118), (0, .040, .139), .013, .010))


def pan(p):
    m = p.copy(); m[:, 0] = np.abs(m[:, 0])
    z = p[:, 2]
    width = .165 + .055 * np.exp(-((z - .30) / .16) ** 2) - .02 * np.clip((z - .42) / .1, 0, 1)
    q = p / np.stack([width / .17, np.ones_like(z), np.ones_like(z)], 1)
    tray = box(q, (0, .088, 0), (.17, .022, .47), .020)
    dish = egg(p, (0, .175, -.02), (.16, .078, .46))
    edge = cone(m, (.168, .10, -.40), (.168, .10, .16), .017, .017)
    return join(.02, np.maximum(tray, -dish), edge)


def steel(p):
    m = p.copy(); m[:, 0] = np.abs(m[:, 0])
    runner = np.minimum.reduce([cone(m, (.19, .0085, -.40), (.19, .0085, .40), .0085, .0085),
                                cone(m, (.19, .0085, .40), (.19, .045, .52), .0085, .0085), cone(m, (.19, .0085, -.40), (.19, .045, -.50), .0085, .0085)])
    posts = np.minimum(cone(m, (.19, .012, .27), (.165, .075, .27), .010, .012), cone(m, (.19, .012, -.27), (.165, .075, -.27), .010, .012))
    bars = np.minimum(cone(m, (0, .062, .27), (.18, .062, .27), .012, .012), cone(m, (0, .062, -.27), (.18, .062, -.27), .012, .012))
    handle = np.minimum.reduce([cone(m, (.17, .085, -.02), (.215, .10, -.05), .011, .011), cone(m, (.215, .10, -.05), (.222, .155, -.16), .011, .011), cone(m, (.222, .155, -.16), (.17, .085, -.25), .011, .011)])
    return np.minimum.reduce([runner, posts, bars, handle])


def bumpers(p):
    m = p.copy(); m[:, 0] = np.abs(m[:, 0])
    return np.minimum.reduce([cone(m, (.185, .088, .43), (.215, .088, .47), .027, .025), cone(m, (.185, .088, -.43), (.215, .088, -.47), .027, .025),
                              cone(m, (.205, .088, .47), (.09, .088, .505), .018, .016), cone(m, (.205, .088, -.47), (.09, .088, -.50), .018, .016)])


def mesh(field, lo, hi, step, faces):
    lo, hi = V(lo), V(hi)
    n = np.ceil((hi - lo) / step).astype(int) + 1
    g = np.stack(np.meshgrid(*[lo[i] + np.arange(n[i]) * step for i in range(3)], indexing='ij'), -1)
    d = np.concatenate([field(chunk.reshape(-1, 3)) for chunk in np.array_split(g, 16)]).reshape(n)
    v, f, _, _ = marching_cubes(d, 0, spacing=(step,) * 3)
    v = v + lo
    if len(f) > faces:
        v, f = fast_simplification.simplify(v.astype('f4'), f.astype('i4'), target_count=faces)
    e = 1e-3
    normal = np.stack([field(v + e * V(a)) - field(v - e * V(a)) for a in ((1, 0, 0), (0, 1, 0), (0, 0, 1))], 1)
    normal /= np.linalg.norm(normal, axis=1, keepdims=True) + 1e-9
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    if (np.cross(b - a, c - a) * normal[f[:, 0]]).sum() < 0:
        f = f[:, ::-1]
    return v.astype('f4'), normal.astype('f4'), f.astype('u4')


def skin(v):
    d = np.stack([cone(v, *JOINTS[b], 0, 0) for b in ORDER], 1)
    first = d.argmin(1)
    # Near the shoulders and hips the nearest segment is not always the owner.
    w = np.zeros_like(d)
    for i, b in enumerate(ORDER):
        mine = first == i
        allow = [i] + [ORDER.index(x) for x in SHARE[b].split()]
        q = d[np.ix_(mine, allow)]
        w[np.ix_(mine, allow)] = (1 / (q + .012)) ** 5
    two = np.argsort(-w, 1)[:, :2]
    wt = np.take_along_axis(w, two, 1)
    wt /= wt.sum(1, keepdims=True)
    return two.astype('u1'), wt.astype('f4')


parts = {
    'body': mesh(body, (-.60, -.02, -.22), (.60, 1.60, .24), .0085, 11000),
    'helmet': mesh(helmet, (-.15, -.04, -.20), (.15, .29, .19), .004, 4200),
    'visor': mesh(visor, (-.15, .03, -.02), (.15, .20, .17), .0015, 3000),
    'chin': mesh(chin, (-.08, -.01, .09), (.08, .07, .16), .003, 400),
    'pan': mesh(pan, (-.28, .02, -.55), (.28, .24, .55), .006, 3000),
    'steel': mesh(steel, (-.25, -.01, -.53), (.25, .19, .55), .0032, 4200),
    'bumpers': mesh(bumpers, (-.26, .04, -.53), (.26, .14, .54), .004, 1200),
}


# ---- spectators: (upper arm end, hand) for each side, seen from the front
POSES = {'stand': (((.335, 1.13, .01), (.215, .97, .15)),) * 2,
         'cheer': (((.40, 1.52, .05), (.36, 1.84, .10)), ((.41, 1.50, .05), (.33, 1.81, .13))),
         'film': (((.30, 1.18, .13), (.075, 1.40, .33)), ((.335, 1.13, .01), (.215, .97, .15)))}


def spectator(pose):
    def arms(p, radius, grow, only=None):
        out = []
        for side, (elbow, hand) in zip((1, -1), POSES[pose]):
            f = V((side, 1, 1)); e, h = V(elbow) * f, V(hand) * f
            if only == 'hand':
                out.append(egg(p, h + (h - e) / np.linalg.norm(h - e) * .05, (.048, .058, .048)))
            else:
                out += [cone(p, V((side * .195, 1.395, 0)), e, radius, radius * .9), cone(p, e, h, radius * .9, radius * .72)]
        return np.minimum.reduce(out) if only else join(grow, *out)

    def jacket(p):
        m = p.copy(); m[:, 0] = np.abs(m[:, 0])
        quilt = .006 * np.sin(p[:, 1] * 62)
        trunk = join(.07, egg(p, (0, 1.27, 0), (.215, .24, .155)), egg(p, (0, 1.02, 0), (.205, .20, .155)), egg(m, (.17, 1.395, 0), (.085, .08, .085)))
        trunk = np.maximum(trunk, .84 - p[:, 1]) + quilt
        collar = np.maximum(np.abs(cone(p, (0, 1.44, 0), (0, 1.53, .01), .092, .088)) - .014, p[:, 1] - 1.545)
        return join(.03, trunk, arms(p, .068, .03), collar)

    def trousers(p):
        m = p.copy(); m[:, 0] = np.abs(m[:, 0])
        return join(.05, cone(m, (.095, .88, 0), (.115, .50, .015), .102, .082), cone(m, (.115, .50, .015), (.125, .14, -.01), .080, .078), egg(p, (0, .90, 0), (.17, .10, .125)))

    def boots(p):
        m = p.copy(); m[:, 0] = np.abs(m[:, 0])
        return join(.03, cone(m, (.125, .15, -.02), (.127, .06, -.01), .062, .058), egg(m, (.132, .045, .055), (.055, .05, .135)))

    def face(p):
        return join(.02, egg(p, (0, 1.625, .005), (.078, .112, .096)), egg(p, (0, 1.60, .098), (.014, .022, .020)), cone(p, (0, 1.48, 0), (0, 1.58, 0), .055, .055))

    def hat(p):
        cap = np.maximum(egg(p, (0, 1.665, -.008), (.098, .105, .113)), 1.648 - .25 * p[:, 2] - p[:, 1])
        brim = np.maximum(egg(p, (0, 1.665, -.008), (.106, .115, .121)), np.abs(p[:, 1] - 1.668 + .25 * p[:, 2]) - .022)
        return np.minimum.reduce([cap, brim, egg(p, (0, 1.79, -.015), (.036, .034, .036))])

    lo, hi = (-.56, -.02, -.25), (.56, 1.98, .45)
    fields = [(jacket, 560), (trousers, 200), (boots, 130), (face, 170), (hat, 190), (lambda p: arms(p, 0, 0, 'hand'), 80)]
    vs, ns, fs, ps, n = [], [], [], [], 0
    for i, (field, faces) in enumerate(fields):
        v, nn, f = mesh(field, lo, hi, .016, faces)
        vs.append(v); ns.append(nn); fs.append(f + n); ps.append(np.full(len(v), i, 'f4')); n += len(v)
    return np.concatenate(vs), np.concatenate(ns), np.concatenate(fs), np.concatenate(ps)


def write(path, parts):
    blob, views, accessors, meshes, nodes = b'', [], [], [], []

    def put(a, kind):
        nonlocal blob
        blob += b'\0' * (-len(blob) % 4)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes})
        acc = {'bufferView': len(views) - 1, 'componentType': {'f4': 5126, 'u2': 5123}[a.dtype.str[1:]], 'count': len(a) if a.ndim > 1 else a.size, 'type': kind}
        if kind == 'VEC3':
            acc.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        accessors.append(acc)
        blob += a.tobytes()
        return len(accessors) - 1

    for name, (v, n, f, *part) in parts.items():
        att = {'POSITION': put(v, 'VEC3'), 'NORMAL': put(n, 'VEC3')}
        if name == 'body':
            b, w = skin(v)
            att['_BONE'], att['_WEIGHT'] = put(b.astype('u2'), 'VEC2'), put(w, 'VEC2')
        if part:
            att['_PART'] = put(part[0], 'SCALAR')
        meshes.append({'name': name, 'primitives': [{'attributes': att, 'indices': put(f.ravel().astype('u2'), 'SCALAR')}]})
        nodes.append({'name': name, 'mesh': len(meshes) - 1})
        print(name, len(v), len(f))
    blob += b'\0' * (-len(blob) % 4)
    doc = json.dumps({'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes,
                      'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}).encode()
    doc += b' ' * (-len(doc) % 4)
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(doc) + len(blob)) + struct.pack('<II', len(doc), 0x4E4F534A) + doc + struct.pack('<II', len(blob), 0x004E4942) + blob)
    print(path.name, path.stat().st_size)


data = Path(__file__).resolve().parent.parent / 'data'
write(data / 'rider.glb', parts)
write(data / 'crowd.glb', {pose: spectator(pose) for pose in POSES})
