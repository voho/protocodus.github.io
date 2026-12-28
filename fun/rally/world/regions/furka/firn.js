// Alternate granular snow with darker, wet material where it melts into
// the soil. The ice fall carries longer streaks of eroded moraine.
export function firn(c) {
  const grit = c.texture('geology/sand-grit'), variation = c.texture('geology/terrain-variation');
  for (const mesh of c.root.children) {
    const ice = mesh.name === 'Glacier';
    if (!ice && mesh.name !== 'Old snow') continue;
    const { material } = mesh;
    if (ice) material.defines = { ...material.defines, ICE_FALL: '' };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowGrit = { value: grit };
      shader.uniforms.uSnowWind = { value: variation };
      shader.vertexShader = 'varying vec3 vSnow;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSnow = position;');
      shader.fragmentShader = 'uniform sampler2D uSnowGrit, uSnowWind; varying vec3 vSnow;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
        vec2 face = vSnow.xz + vSnow.y * vec2(.37, -.71);
        #ifdef ICE_FALL
          vec3 swirl = texture2D(uSnowWind, face * vec2(.0046,.0027)).rgb;
          vec3 rift = texture2D(uSnowWind, face * vec2(.015,.041) + swirl.gr * .22).rgb;
          float streak = texture2D(uSnowWind, face * vec2(.056,.013) + rift.gb * .11).g;
          float moraine = smoothstep(.54,.77,.32*swirl.b+.26*rift.r+.42*streak);
          float cleft = 1. - smoothstep(.035,.21, abs(rift.r - .43) + .36 * (1.-streak));
          diffuseColor.rgb *= mix(vec3(.82,.93,.97),vec3(.39,.55,.63),cleft);
          diffuseColor.rgb *= mix(vec3(1.),vec3(.58,.51,.48),moraine);
        #else
          vec3 wind = texture2D(uSnowWind, face * .126).rgb;
          float grit = texture2D(uSnowGrit, face * .53 + wind.gb * .072).g;
          float wet = 1. - smoothstep(.54,.89,diffuseColor.b+.58*(wind.r-.5)+.46*(grit-.26));
          diffuseColor.rgb *= mix(vec3(.88,.94,1.),vec3(.49,.51,.55),wet);
          diffuseColor.rgb *= clamp(.68+.28*wind.g+.46*grit,.67,1.14);
        #endif
      `);
    };
    material.customProgramCacheKey = () => ice ? 'furka-ice' : 'furka-snow';
  }
}
