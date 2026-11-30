# bike.glb — the 20-inch race BMX (built in Blender)

Not downloaded: `tools/blender/bike.py` builds it, from the repository root
(two seconds; nothing is rendered):

    blender --background --factory-startup \
        --python fun/steil/tools/blender/bike.py -- --out fun/steil/assets/models

(Blender 4.2 or later; built with 5.3.) `--preview DIR` also renders the
assembled bike with Cycles on the CPU (side, chase, front, drivetrain, bars);
`--views bike-side,bike-chase` picks some. `tools/blender/kit.py` holds the
makers both this script and `rider.py` use: lofts, sweeps, tubes, lathed
outlines, plates. Nothing is subdivided or decimated — every tube was given
the sides it needs.

## The subject

A chromoly race BMX in the Pro XXL size: 20 × 1.95 knobby tyres on 36-spoke
406 mm rims, a 985 mm wheelbase, a 74° head angle, 375 mm chainstays, a
295 mm bottom-bracket height, 8-inch rise four-piece-style bars 740 mm
wide with a crossbar, a 50 mm front-load stem, 175 mm three-piece cranks, 44 × 16
gearing on half-inch chain, a single rear V-brake with its lever on the
right, flat pinned pedals and a slim saddle on a short post.

Those dimensions are not this file's to choose. `GEOM` in `bike.py` is a
literal copy of `BIKE.geom` in `js/config/bike.js` — the numbers the physics
rolls and the rider's inverse kinematics reaches for — and `bike_frame`'s
extras carry it back out, so `tests/models-check.mjs` can hold the three
together. What `BIKE.geom` leaves open the script takes from a current race
frame: a 71° seat tube, a 116 mm head tube, a 49 mm chainline, 110 mm and
100 mm hubs. `geom.seat` is the saddle's top at its widest point; `geom.grip`
is the middle of the hand, which sits at the outer end of a 130 mm grip.

## The frame

Every node sits at its own origin with no transform, in metres.

| node | what | tris | extras |
|---|---|---|---|
| `bike_frame` | Origin at the **bottom bracket**; +x left, +y up, +z forward. Head tube flared for an integrated headset, top, down and seat tubes, gussets above and below the head joint, oval chainstays, seat stays bowed round the tyre with a brake bridge, dropout plates; the saddle, post and clamp; the chain as one swept loop round ring and cog; the rear V-brake (bosses, arms, pads, the bare cable over the tyre) and its housing along the top tube. | 1040 | `geom`: the copy of `BIKE.geom` |
| `bike_fork` | **FORK space**: origin at the lower headset point, +y up the steering axis, +z ahead. Headset cups, crown, two legs tapered from 31 mm to 19 mm with the 30 mm offset in their lean, dropout tabs; stem, bars, crossbar, flanged grips, the brake lever and its housing, and the number plate (a bowed shield with "27" in raised strokes). | 1180 | `gripAxis: [0.98033, 0.05138, −0.19056]`: unit direction of the LEFT grip, outboard (swept back 11°, up 3°). The right grip's is its mirror in x. |
| `bike_wheel_f` | Origin at the **axle**, the axle along x. Casing, 96 tread blocks in 48 rows (a pair on the crown, then a pair on the shoulders) with their tops on `geom.wheelRadius`, double-wall rim, hub with flanges, axle nuts, 36 spokes laced three-cross as three-sided prisms, the valve 5° round from +y. | 2478 | — |
| `bike_wheel_r` | The same, with the driver and the 16-tooth cog on the drive side (−x) at the chainline. | 2658 | — |
| `bike_crank` | Origin on the **bottom-bracket axle**. Spindle, both arms and the 44-tooth ring on a four-arm spider at x = −0.049. Drawn level with the **left arm forward** (+z) and the right arm back. | 712 | — |
| `bike_pedal` | Origin on the **pedal axle at the middle of the platform**: a 94 × 100 mm cage on a barrel with eight pins a face. The same in ±x and top to bottom, so one mesh is drawn for both feet, unmirrored. | 276 | `top: 0.011`: height above the axle of the pin tips a sole stands on |

8344 triangles in all (budget 9000); 8620 as drawn, the pedal twice.
`POSITION` and `NORMAL` only: no UVs, no textures, no vertex colours. Round
parts are shaded smooth and plates hard, by a crease angle per part.

Put together as `bike.py#assemble` does it (frame space):

    frame   identity
    fork    T(0, headset.y, headset.z) · Rx(−headAngle) · Ry(steer)
    front   fork · T(0, forkAxle.y, forkAxle.z) · Rx(spinF)
    rear    T(0, rearAxle.y, rearAxle.z) · Rx(spinR)
    crank   Rx(crank)
    pedals  at crank · (±pedalQ, 0, ±crankL), kept level

Rolling or pedalling forwards is a **positive** turn about +x for both
wheels and the crank. The two halves of the brake housing meet on top of
the top tube 40 mm behind the steering axis, so they part by a centimetre at
15° of lock and by nothing going straight.

## Materials are roles

Each primitive's material name is a role; the game owns the look.

| role | on | preview colour |
|---|---|---|
| `framePaint` | frame tubes, gussets, dropouts | `#d8321f` |
| `forkPaint` | fork crown, legs and tabs | `#16181c` |
| `steel` | bars and crossbar, cranks and spindle, cog, axle nuts, bolts, brake bosses and cable, valve stem, pedal axle and pins | `#c9ccd0`, polished |
| `alloy` | stem, headset, seat post and clamp, chainring, hubs, brake arms and lever | `#23262b`, anodised |
| `rubber` | brake pads, cable housing, valve cap | `#0d0d0e` |
| `tyre` | casing and tread | `#151516` |
| `rim` | rims | `#1b1d21` |
| `spoke` | spokes | `#b9bcc2` |
| `grip` | grips | `#101113` |
| `seat` | saddle | `#141416` |
| `plate`, `plateNumber` | number plate and its digits | `#f1efe8`, `#111214` |
| `chain` | chain | `#8d8f94` |
| `pedal` | pedal bodies | `#1d1f23` |

If the file fails to load, the procedural stand-in in `js/bike-model.js`
stays.
