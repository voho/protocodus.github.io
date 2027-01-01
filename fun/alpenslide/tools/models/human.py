"""People from the MakeHuman base mesh.

The body, its skeleton, its skin weights and the shapes that turn the neutral
body into a man or a woman of some age and build are MakeHuman's, released
under CC0 and read here from a checkout of MPFB2 (see ../../README.md for the
one command that fetches it). This module morphs the body, finds its joints
and bends it by its bones; what the figure wears is built on top in Blender.

Everything returned is in the game's space: metres, +y up, facing +z, the
figure's own left at +x, feet on y = 0.
"""
import gzip, json
from pathlib import Path
import numpy as np

BODY = 13380            # the first vertices are the body; the rest are helpers and joint cubes
SCALE = 0.1             # the files are in decimetres


class Human:
    def __init__(self, mpfb, shape):
        """shape: {target name under targets/macrodetails, without .target.gz: weight}"""
        data = Path(mpfb) / 'src/mpfb/data'
        verts, faces, groups, group = [], [], {}, None
        for line in open(data / '3dobjs/base.obj'):
            if line.startswith('v '):
                verts.append([float(x) for x in line.split()[1:4]])
            elif line.startswith('g '):
                group = line.split()[1]
            elif line.startswith('f '):
                face = [int(x.split('/')[0]) - 1 for x in line.split()[1:]]
                faces.append(face)
                groups.setdefault(group, []).append(len(faces) - 1)
        v = np.array(verts)
        for name, weight in shape.items():
            with gzip.open(data / f'targets/macrodetails/{name}.target.gz', 'rt') as f:
                rows = np.array([[float(x) for x in line.split()] for line in f if line.strip() and line[0] != '#'])
            if len(rows):      # the body the others are measured from is an empty file
                v[rows[:, 0].astype(int)] += rows[:, 1:] * weight
        v *= SCALE
        cubes = {name: sorted({i for f in fs for i in faces[f]}) for name, fs in groups.items() if name.startswith('joint-')}
        v[:, 1] -= v[cubes['joint-ground']].mean(0)[1]
        self.v = v
        self.faces = faces
        self.groups = groups
        self.joint = {name[6:]: v[idx].mean(0) for name, idx in cubes.items()}
        rig = json.load(open(data / 'rigs/standard/rig.game_engine.json'))
        at = lambda end: self.joint[end['cube_name'][6:]] if end['strategy'] == 'CUBE' else v[end['vertex_indices']].mean(0)
        self.bones = {name: (b['parent'], at(b['head']).copy(), at(b['tail']).copy()) for name, b in rig.items()}
        weights = json.load(open(data / 'rigs/standard/weights.game_engine.json'))['weights']
        self.names = list(self.bones)
        self.w = np.zeros((len(v), len(self.names)))
        for name, rows in weights.items():
            rows = np.array(rows).reshape(-1, 2)
            self.w[rows[:, 0].astype(int), self.names.index(name)] = rows[:, 1]
        total = self.w.sum(1, keepdims=True)
        self.w = np.where(total > 0, self.w / np.maximum(total, 1e-9), 0)
        self.height = v[:BODY, 1].max()

    def part(self, *names):
        """Faces of the named groups, as lists of vertex indices."""
        return [self.faces[f] for name in names for f in self.groups[name]]

    def posed(self, turns, root=(0, 0, 0)):
        """The vertices and the bone heads after turning bones.

        turns: {bone: rotation matrix, or (axis, radians), or a list of those
        applied in order}, each in the game's own axes about the bone's head,
        on top of whatever its parent has done."""
        world, heads = {}, {}

        def matrix(name):
            if name in world:
                return world[name]
            parent, head, _ = self.bones[name]
            m = matrix(parent) if parent else np.eye(4)
            turn = turns.get(name)
            if turn is not None:
                r = np.eye(3)
                for step in (turn if isinstance(turn, list) else [turn]):
                    r = (step if isinstance(step, np.ndarray) else rot(*step)) @ r
                local = np.eye(4)
                local[:3, :3] = r
                local[:3, 3] = head - r @ head
                m = m @ local
            world[name] = m
            heads[name] = m[:3, :3] @ head + m[:3, 3]
            return m

        stack = np.stack([matrix(name) for name in self.names])          # bones, 4, 4
        blend = np.einsum('vb,bij->vij', self.w, stack)
        blend[self.w.sum(1) == 0] = np.eye(4)
        out = np.einsum('vij,vj->vi', blend[:, :3, :3], self.v) + blend[:, :3, 3]
        shift = np.array(root, float)
        tails = {name: world[name][:3, :3] @ self.bones[name][2] + world[name][:3, 3] + shift for name in self.names}
        return out + shift, {name: heads[name] + shift for name in self.names}, tails


def rot(axis, angle):
    axis = np.asarray({'x': (1, 0, 0), 'y': (0, 1, 0), 'z': (0, 0, 1)}.get(axis, axis) if isinstance(axis, str) else axis, float)
    axis = axis / np.linalg.norm(axis)
    x, y, z = axis
    c, s = np.cos(angle), np.sin(angle)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) * c + s * k + (1 - c) * np.outer(axis, axis)
