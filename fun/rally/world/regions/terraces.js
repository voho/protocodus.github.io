// The terraces of a hill drawn by its height: a dark bank between two treads, and
// every tread as green or as golden as its own rice. The ground meshes are too
// coarse to show them from a distance. `step` is the height from bank to bank.
export const terraces = (step) => `
vec3 terraced(vec3 colour, vec3 at, float share) {
  float level = at.y / ${step.toFixed(2)}, width = fwidth(level), tread = floor(level + .5);
  // Too narrow to be seen, they blend into one slope.
  share *= 1. - smoothstep(.35, 1., width);
  float ripe = fract(sin(tread * 12.9898 + floor((at.x + at.z * .6) / 67. + sin(tread) * 3.) * 78.233) * 43758.5453);
  colour *= mix(vec3(1.), mix(vec3(.66, .92, .6), vec3(1.2, 1.1, .82), ripe), share);
  float bank = 1. - smoothstep(.1, .2 + width, abs(fract(level) - .5));
  return mix(colour, colour * vec3(.36, .5, .32), bank * share);
}`;
