// The same contours continue from the hand-levelled valley plots to the
// distant hills. Broad bends in the drainage and individual harvest dates
// give adjacent farms different widths and colours. Keep their edges fixed
// in world space even as the view distance changes.
export const terraces = (step) => `
vec3 terraced(vec3 colour, vec3 at, float share, float remote, sampler2D grain) {
  vec2 p = at.xz;
  vec3 hollow = texture2D(grain, mat2(.8,.6,-.6,.8)*p/523.).rgb - .5;
  vec3 tiller = texture2D(grain, p.yx/116.+hollow.rb*.056).rgb - .5;
  float level = at.y / ${step.toFixed(2)};
  // Follow the physical steps beside the road. Further afield, the
  // survey only captures whole hills, not the walls between rice beds.
  float catchment = .91*sin(dot(p,vec2(.021,.013))) + .62*sin(dot(p,vec2(.014,-.023)));
  level += remote*(catchment + 1.28*hollow.b + .35*sin(.54*level+catchment));
  float width = fwidth(level), bed = floor(level + .5);
  float phase = fract(level) + .106*tiller.b;
  float visible = 1. - smoothstep(.19,.85,width);
  // Field boundaries follow separate gullies, ending at a bank above
  // or below. Their paths bow round the ridges. Neighbouring groups of
  // treads can be green, ripe or already cut at the same elevation.
  float run = dot(p,vec2(.0091,-.0056)) + .44*sin(dot(p,vec2(.013,.015)))
            + .71*hollow.r + .11*tiller.g + .021*level;
  float filterWidth = fwidth(run);
  float parcel = floor(run), lot = fract(.41421*parcel+.61803*floor((bed+4.*fract(parcel*.41))*.24));
  float verge = abs(fract(run+.5)-.5);
  float divider = (1.-smoothstep(.007,.023+filterWidth*.35,verge))*(1.-smoothstep(.025,.10,filterWidth));
  float plotWeight = remote*(1.-smoothstep(.045,.19,filterWidth))*smoothstep(0.,.04+filterWidth,verge);
  float harvest = smoothstep(.64,.94,lot+.24*hollow.b)*plotWeight*visible;
  float row = fract((bed+.5)*.38197 + .13*sin(bed*2.7));
  float ripe = smoothstep(-.28,.14,.95*hollow.g+.39*tiller.r+.22*(row-.5)*visible
                         +.45*plotWeight*visible*(lot-.5));
  vec3 hue = mix(vec3(.48,.91,.53),vec3(1.12,1.04,.84),ripe);
  // Narrow earthen bank with a grassy lip, and water showing in some
  // recently planted beds. Filter both before a tread is sub-pixel.
  float bank = 1.-smoothstep(.049,.18+.38*width,abs(phase-.50+.052*row));
  float lip = 1.-smoothstep(.014,.092+.24*width,abs(phase-.71));
  float water = (1.-smoothstep(.02,.117+.23*width,abs(phase-.25))) * (1.-ripe);
  vec3 field = colour * hue * (1.+.33*tiller.g+.23*hollow.r+.18*(row-.5)*visible);
  field *= mix(vec3(1.),vec3(1.05,.82,.62),harvest);
  float rim=max(bank*visible*(.64+.57*hollow.r),divider*remote*.56);
  field = mix(field, field*vec3(.30,.46,.37), rim);
  field *= 1.+lip*vec3(.17,.28,.14)*visible;
  field = mix(field, vec3(.24,.32,.27), water*visible*.38);
  return mix(colour, field, share);
}`;
