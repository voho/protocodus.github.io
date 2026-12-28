// Blend offset samples over a triangular grid. The sample derivatives stay
// in the original UV space, so crossing a grid edge never selects a blurry
// mip. Re-normalise the variance to keep roughly the same grain throughout.
export const scatteredTexture = `
vec2 patchOffset(vec2 corner) {
  vec3 t=fract(corner.xyx*vec3(.1031,.11369,.13787));
  t+=dot(t,t.yzx+19.19);
  return fract((t.xx+t.yz)*t.zy);
}

vec3 brokenGrain(sampler2D source, vec2 at, vec3 mean) {
  vec2 lattice=mat2(1.,0.,-.57735,1.1547)*at*1.72;
  vec2 base=floor(lattice), f=fract(lattice);
  float flip=step(1.,f.x+f.y);
  vec2 tip=base+flip;
  vec2 edge=mix(f,1.-f,flip);
  vec3 w=vec3(1.-edge.x-edge.y,edge);
  w*=w;
  vec2 dx=dFdx(at),dy=dFdy(at);
  vec2 direction=vec2(1.-2.*flip,0.);
  vec3 a=textureGrad(source,at+patchOffset(tip),dx,dy).rgb;
  vec3 b=textureGrad(source,at+patchOffset(tip+direction),dx,dy).rgb;
  vec3 c=textureGrad(source,at+patchOffset(tip+direction.yx),dx,dy).rgb;
  return mean+((a-mean)*w.x+(b-mean)*w.y+(c-mean)*w.z)*inversesqrt(dot(w,w));
}
`;

// Carry field boundaries in the orthophoto through the middle distance.
// The long patches run with the relief. The shorter grain is displaced by
// that same growth pattern instead of repeating in axis-aligned squares.
export const hillside = `
vec3 hillsideTint(sampler2D grain, vec3 at, vec3 survey, vec3 neighbourhood) {
  vec2 p=at.xz+at.y*vec2(.31,-.23);
  vec3 roll=texture2D(grain,mat2(.8,.6,-.6,.8)*p/487.).rgb-.5;
  vec3 stain=texture2D(grain,at.zx/143.+roll.xz*.069+at.y*vec2(.0016,.0032)).rgb-.5;
  vec3 tufts=texture2D(grain,mat2(.51,-.86,.86,.51)*p/32.7+stain.zy*.047).rgb-.5;
  float dry=.44*roll.b+.39*stain.g+.17*tufts.r;
  float light=1.+.38*roll.g+.39*stain.b+.29*tufts.g;
  // Long shallow ridges in the survey used to lose their last field
  // boundaries in haze. Put the small variation along those edges.
  vec3 contrast=(survey-neighbourhood)/max(.04, dot(neighbourhood,vec3(.333)));
  float margin=smoothstep(.15,.55,length(contrast));
  float scuff=smoothstep(.10,.29,.37*stain.r+.39*tufts.g+.24*roll.g);
  light+=.17*(scuff-.24)+.20*tufts.b-.12*margin*max(0.,-.5*contrast.g);
  vec3 detail=clamp(survey-neighbourhood,-.37*survey,.35*survey);
  return (survey+.60*detail) * max(.51,light) * (1.+dry*vec3(.48,.16,-.20));
}
`;

// The aerial image blends surf, fields and cliff into one pale band.
// Cut through it with rock beds, a wet ledge and small patches of turf.
// Use the same coordinates on the outer relief and the road tiles.
export const headland = `
vec3 seaCliff(sampler2D rough, sampler2D rock, vec3 at, float steepness, vec3 survey) {
  vec3 breakage = texture2D(rough, at.xz / 187. + at.y * vec2(.001, -.003)).rgb - .5;
  vec2 beds = vec2(dot(at.xz, vec2(.82, -.57)), at.y + dot(at.xz, vec2(.27, .16)));
  vec2 warp = breakage.xz * vec2(5., 3.);
  vec3 joints = texture2D(rough, (beds + warp) / vec2(58., 129.)).rgb - .5;
  vec2 crossBed = vec2(dot(at.xz, vec2(.57, .82)), at.y - dot(at.xz, vec2(.14, .21)));
  vec3 slab = texture2D(rock, (beds + warp + joints.xy * 1.4) / vec2(59., 37.)).rgb;
  vec3 split = texture2D(rough, (crossBed + warp.yx) / vec2(49., 74.)).rgb - .5;
  float ledge = .45 * breakage.g + .30 * joints.b + .25 * split.g;
  float wash = 1. - smoothstep(2., 12., at.y + ledge * 5.);
  float steep = smoothstep(.057, .21, steepness + .20 * ledge);
  float grey = 1. - smoothstep(.035, .26, (survey.g - survey.b) / max(.02, survey.g));
  float exposure = max(wash, steep * .82 + grey * .54) * (1. - smoothstep(53., 135., at.y));
  float grit = clamp(slab.g / max(.01, textureLod(rock, vec2(.5), 12.).g), .45, 1.67);
  float value = (.108 + .062 * breakage.r + .077 * joints.g + .061 * split.b) * grit;
  vec3 stone = vec3(1.02, .99, .95) * value * (1. - .46 * wash);
  return mix(survey * (1. + .39 * ledge + .18 * split.r), stone, .91 * min(1., exposure));
}
`;
