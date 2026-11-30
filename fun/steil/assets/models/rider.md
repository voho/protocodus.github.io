# rider.glb — the rider (built in Blender)

Not downloaded: `tools/blender/rider.py` builds it, from the repository root
(three seconds; nothing is rendered):

    blender --background --factory-startup \
        --python fun/steil/tools/blender/rider.py -- --out fun/steil/assets/models

(Blender 4.2 or later; built with 5.3.) `--preview DIR` also builds the
bicycle, stands the rider on it in the attack position with a two-bone
solver and renders the pair with Cycles on the CPU — chase, side, front,
hands, feet, head — plus the standing figure and the knee and elbow folded
to 150°; `--views pair-chase,rider-stand` picks some. It prints the elbow
and knee angles and the centre of mass of the pose, which is the check that
this skeleton and `BIKE.geom` fit each other. The method is Alpen's
`riders.py`: every surface is lofted or swept from a table and smoothed with
one level of Catmull-Clark, then collapsed part by part to the node's budget.

## The subject

A downhill racer, 1.78 m, in summer race kit: a full-face helmet with a
peak, goggles and their strap; a loose long-sleeved jersey with side panels,
a chest band and cuffs in a second colour; gloves; tapered race pants over
knee guards; flat-soled skate shoes. No face: goggles and chin bar cover it.

The skeleton is `RIDER.skeleton` in `js/config/rider.js`, of which
`SKELETON` in `rider.py` is a literal copy: hip joints 180 mm apart, the
waist pivot 105 mm above them, shoulders 370 mm apart and 400 mm above the
waist, the neck pivot 470 mm above it; upper arm 320, forearm 260, thigh 435
and shin 435 mm; the ankle 95 mm above the sole.

## The frame

One node per rigid segment of the rig, each at its joint with no transform,
in metres. **The left side is authored.** The game makes the right-hand twin
of the six limb nodes by negating x in the node's own space and reversing
the index order.

| node | what | tris | extras |
|---|---|---|---|
| `rider_pelvis` | Origin **midway between the hip joints**; +x left, +y up the spine, +z ahead. The seat of the pants, domed on top about the waist pivot so the jersey's hem rides over it. | 400 | `hip: [x, y, z]` left hip joint; `waist: [y, z]` where the torso hinges |
| `rider_torso` | Origin at the **waist pivot**; same axes. Jersey from hem (135 mm below the pivot) to collar, and the neck. | 1800 | `shoulder: [x, y, z]` left shoulder joint; `neck: [y, z]` where the head turns |
| `rider_head` | Origin at the **neck pivot**; +z is where he looks. Helmet shell with its chin bar and crown ridge, peak, goggles and strap, three chin vents. | 3328 | — |
| `rider_upperArm` | Origin at the **shoulder**; the bone runs down −y. Sleeve with an arm band. | 620 | `len` to the elbow |
| `rider_foreArm` | Origin at the **elbow**; −y to the wrist. Sleeve, cuff, the glove's wrist. | 718 | `len` to the wrist |
| `rider_hand` | Origin at the **wrist**. A gloved left hand closed on a 30 mm grip: the grip's axis is **+x** (towards the little finger) through `palm`, −y runs to the knuckles, +z is the back of the hand, the thumb is on −x. | 640 | `palm: [x, y, z]` centre of the grip |
| `rider_thigh` | Origin at the **hip joint**; −y to the knee. | 700 | `len` to the knee |
| `rider_shin` | Origin at the **knee**; −y to the ankle. Lower leg of the pants and the knee guard, which belongs to the shin so that it cups the knee as the leg folds. | 998 | `len` to the ankle |
| `rider_foot` | Origin at the **ankle**; +y up the shin, +z to the toes, +x left. Shoe and sole; the sole is flat at y = `sole[0]`. | 700 | `sole: [y, z]` the point that stands over the pedal axle |

9904 unique triangles (budget 12,000); 14,280 as drawn. `POSITION` and
`NORMAL` only.

In the four limb bones **+x is the side the joint bends towards** — the
point of the elbow, the kneecap — as in Alpen's rider, so the solver rolls
each bone until its +x faces the pole of the bend. Because a right-hand twin
is its left with x negated, a right limb's bend faces its −x: build the
right bone's frame with x = −(bend direction), or solve it as a left limb in
the mirror and conjugate with diag(−1, 1, 1), which is what
`rider.py#attack_pose` does. For both hands the node's +x points to the
bike's left along the grip: `gripAxis` from `bike_fork` for the left hand,
`(gripAxis.x, −gripAxis.y, −gripAxis.z)` for the right. The feet keep the
body's axes, so a right foot is the left one with x negated and nothing else.

Every joint end is a ball about the joint, the same radius on both sides of
it (elbow 54 mm, knee 72, wrist 31, ankle 44; the shoulder and hip balls sink
into the trunk), so elbows and knees stay closed folded to 150°.

On the bike (`BIKE.geom`), standing on level pedals with the hips at
[y 0.86, z −0.17] above the bottom bracket, the pelvis pitched 34° and the
back a further 24°, the hands reach the grips with the elbows bent 57° and
the feet the pedals with the knees bent 45° (front) and 54° (rear); the
centre of mass of that pose is [0.855, 0.021].

## Materials are roles

Each primitive's material name is a role; the game owns the look.

| role | on | preview colour |
|---|---|---|
| `jersey` | jersey body and sleeves | `#1f5fbf` |
| `jerseyTrim` | side panels, chest band, collar, arm bands, cuffs | `#f2c230` |
| `pants` | pelvis, thighs, lower legs | `#17191d` |
| `pad` | knee guards | `#3a3d43` |
| `glove` | hands and wrists | `#1b1c1f` |
| `shoe`, `sole` | shoe uppers, gum soles | `#25272b`, `#b08a55` |
| `helmet` | helmet shell | `#f3f3f0`, glossy |
| `helmetTrim` | underside of the chin bar and neck roll, crown ridge, vents | `#16171a` |
| `visor` | the peak | `#1f5fbf` |
| `goggleLens`, `goggleStrap` | lens; frame and strap | `#e08a1a` mirrored, `#111214` |
| `skin` | the neck, nothing else | `#c58e6c` |

If the file fails to load, the procedural stand-in in `js/bike-model.js`
stays.
