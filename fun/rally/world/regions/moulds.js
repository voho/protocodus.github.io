import { unpackMesh } from '../packed-mesh.js';

const linear = (value) => value * value;

// The models of a region, each a list of parts with their finish.
export const openModels = (packed) =>
  Object.fromEntries(Object.entries(packed).map(([name, parts]) => [
    name,
    parts.map(({ finish, reach, slot, ...mesh }) => ({ finish, reach, slot, geometry: unpackMesh(mesh, linear) })),
  ]));
