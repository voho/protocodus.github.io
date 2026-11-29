// World-space bending keeps the photographed silhouette, branch mesh and sun
// shadow together through the distance transition. Elevation is in metres.
export const treeWind = `
  uniform float windTime;
  vec2 treeSway(vec2 root, float elevation) {
    float height = max(0., elevation);
    float swell = sin(dot(root, vec2(.048,.022)) + windTime*.89);
    float gust = sin(dot(root, vec2(.14,.063)) + windTime*1.56);
    float flex = height * min(.018, height*.00083);
    return flex * (vec2(.91,.40)*(.72*swell+.32*gust) +
                   vec2(-.40,.91)*.14*sin(root.y*.10+windTime*1.29));
  }`;

export function bendBranchMesh(shader, clock) {
  shader.uniforms.windTime = clock;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + treeWind)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 sway=treeSway((modelMatrix*instanceMatrix)[3].xz,position.y*length(instanceMatrix[1].xyz));
      vec2 axisX=instanceMatrix[0].xz, axisZ=instanceMatrix[2].xz;
      transformed.x+=dot(sway,axisX)/max(.0001,dot(axisX,axisX));
      transformed.z+=dot(sway,axisZ)/max(.0001,dot(axisZ,axisZ));`);
}
