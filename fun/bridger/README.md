# Bridger

[Play Bridger](index.html) is a 2D bridge-building game for children and grown-ups.
Hold up a road across a river with wood, steel, cable and stone, press **Go!**, and
watch a vehicle drive across it in a real physics test. Every member glows from
green to red with the force it carries, and the worst moment of the last test stays
on the drawing while you rebuild.

## The Journey

A first visit starts at level 1 of the Journey: forty-eight rivers in eight regions, reached
through the map button (or `#journey-12`). Each region adds something: wood and
triangles, steel and cable, stone arches and snow, wind, then earthquakes and a rocket.

- **Stars.** One for crossing on budget, one for a cheap bridge and one for a bridge
  where no member passes 70% of its strength. Each is earned on its own and kept in
  the browser. A bridge from Solution earns only the first star.
- **Broke first.** After a collapse the builder marks the beam that gave way first. The
  mark goes away once that beam is changed.
- **Repair jobs.** In the last region part of a bridge already stands. Those mossy beams
  cost nothing while they stay where they are, even when a new beam cuts them in two.
  Moving one or changing its material means buying it (`isOld` in `js/mission.js`).
- **Drawbridges.** In the last region a ship is taller than the road. The road parts at a
  split joint, pistons grow by 38% to lift it (`moveLift` in `js/physics.js`), the ship passes,
  the halves lock again and the traffic crosses. While you build, dashed lines show where
  the open bridge will end up, green when the ship fits.
- **Coach.** After a collapse the tip explains whether the first beam was pulled apart or
  squeezed and what helps, and *Show me one beam* points at the next beam of the proven
  design closest to yours (`js/coach.js`).
- **Replay.** After a collapse, Replay runs the same crossing again from just before the
  first beam broke, slowly and close up, with that beam's strain beside it.
- **River of the day.** Crossing it on days in a row builds a streak, shown on the map.
- **Postcard.** The game takes a picture as the vehicle passes mid-river. The win card
  shows it, and a press saves it as a PNG (`js/postcard.js`).
- **Break it.** After a win, the same vehicle crosses again with more and more weight on
  it until the bridge gives way. The most it held is kept for each river.
- **Copy link** on the win card links to the river with your bridge on it. Opening such a
  link never replaces the visitor's own saved bridge.
- **Opening levels.** The two levels after the next unfinished one are open too, so a
  hard river never blocks the way.
- **Hazards.** Snow adds weight to every member that is level enough to hold it. Wind
  pushes and lifts the bridge in gusts. An earthquake shakes everything in bursts.
  Boulders fall on marked spots before the traffic goes, and burst on what they hit.
- **Free rivers.** The map also has a random river, with a choice of budget, a river of
  the day that is the same for everyone, and wild rivers with any vehicle, any weather
  and now and then a drawbridge ([`js/wild.js`](js/wild.js), proven by
  [this tool](tools/bake-wild.mjs)).
- **My best.** The Solution dialog also offers the player's own cheapest bridge that worked on
  this river.
- **Badges.** Twelve goals for special bridges, such as one without wood or one with at most
  twelve beams ([`js/badges.js`](js/badges.js)). Borrowed solutions earn none.
- **Workshop.** Players pick the vehicle, width, water, weather and place of their own river
  and share its link. The link spells out the choices. [`js/workshop.js`](js/workshop.js)
  builds a few bridges in a worker before play, so the budget and the hints are proven too.

[`js/journey.js`](js/journey.js) describes the levels.
[The bake tool](tools/bake-journey.mjs) picks each river, searches for a cheap bridge
and a sturdy one, and stores them as proof in `js/journey-catalog.js`. The budget and
the price for the second star come from those bridges. Run it again after changing a
level or the physics; with level numbers it redoes only those.

## How it plays

- **Grid and bolts.** Free endpoints snap to a 2 m grid. You can also join a member
  at one of its marked connection points. Red bolts are fixed to the ground: the
  two road ends, a bolt on the land behind each bank, a lower bolt on each cliff face
  when it is above the water, and bolts on top of rock piers and islands.
- **Materials.**

  | Material | Cost | Longest | Strength | Notes |
  | --- | --- | --- | --- | --- |
  | Road | $30/m | 2 m pieces | 80 kN | Laid for you; heavy and stiff. Wheels roll only on road. |
  | Wood | $10/m | 6 m | 40 kN | Cheap and light. |
  | Steel | $25/m | 8 m | 110 kN | Strong and long. |
  | Cable | $12/m | 20 m | 90 kN | Light; pulls but goes slack when pushed. |
  | Stone | $16/m | 4.5 m | 170 kN | Heavy; cracks at a pull of 12 kN, so it belongs in arches. |

- **Vehicles.** A 1.5 t car, a 6 t three-axle truck, or a 12 t locomotive with two
  wagons. Heavier vehicles get narrower rivers. The Journey adds a bicycle, a 7 t bus,
  a convoy of three cars and a 19 t rocket hauler.
- **Road.** Each river starts with a flat road laid from bank to bank in 2 m pieces.
  Its cost counts toward the budget. Drag along the deck to replace missing road pieces.
- **Drawing.** Drag from a bolt, joint or gold dot. Gold dots along wood, steel and cable
  show where braces can attach, including between grid points on diagonal members.
  Connecting there splits the original member and the pieces share a physical joint.
  Tap a support with another material to swap it. Double-click, double-tap or use Erase
  on any bridge piece to remove it. Erasing a joint removes the pieces attached to it.
  Undo restores one edit, and Clear restores the starting deck.
- **Mirror.** Builds, erases and swaps on both halves of the bridge at once.
- **Move.** Drags a joint with every member attached to it. The bridge follows as long
  as each member stays legal.
- **Looking around.** Scroll or pinch to zoom and drag an empty spot to pan. During a
  test the camera moves in, and the speed button runs it at half or double speed.
- **Asking first.** New river (top right, away from Go!), Clear and Solution ask before
  they replace a bridge you built. With nothing built they just go ahead. Use your
  browser's Back and Forward buttons to revisit rivers and their saved bridges.
- **Rules.** Joints stay out of the rock and at least 1 m above the water.
- **Bridge ideas.** The help card sketches a beam on a pier, a truss, an arch and a
  cable-stayed bridge. Any bridge that carries the vehicle across within the budget
  wins; one that crosses over budget is reported with how much it went over.

## Physics

[`js/physics.js`](js/physics.js) is a pin-jointed truss solved with XPBD: 24 substeps
of 1/60 s, one projection per member per substep. Every member is an axial spring
with compliance `L / EA`, carries half its own weight on each joint, and breaks when
its force (smoothed over 40 ms) passes its strength. Vehicles roll at a steady speed
along road members; each axle adds its mass to the two joints of the road piece under
it, so the bridge feels the weight and its inertia. The three-axle truck can lift a
rear tyre over a crest or a missing panel and transfer its load onto the other two
axles. The bumper, roof and underside of each moving body can hit the terrain, a
buckled road or loose pieces.
Keep level beams and cables above the deck high enough to clear the vehicle.
Diagonal and upright side braces run alongside the traffic lane.

When a vehicle loses support or strikes an obstruction, each body (the car,
the truck, the locomotive and each wagon) becomes a rigid shape. The solver uses
the same sprite outline and tyre sizes as the moving vehicle, puts contact points
every 30 cm around the body and keeps the carriages coupled. Each body collides
with the terrain and bridge members, and pushes out any joint, snapped piece or
other body that gets inside its outline. Each wheel turns according to its own travel
along the surface and coasts when airborne. A member that snaps splits into two halves that stay
pinned to their own joints, so they dangle and swing. Fallen vehicles, loose joints and
snapped pieces collide with the terrain (along its slope, with friction) and with every
member they touch, and both sides of a contact move by their mass, so a truck landing
on the lower chord loads it and can break it too. Water slows everything down and
lets a vehicle sink slowly. An intact bridge never collides with itself, so a bridge
that holds behaves exactly as it did before.

## Missions

[`js/mission.js`](js/mission.js) builds a river from the seed in the URL
(`#medium-abc123`): span, vehicle, bank faces and slopes, water level, and
sometimes a rock pier or a low island. The paved approaches undulate between the
bolts. Rounded slopes and seeded ripples shape the banks, rocks and riverbed. The
renderer and the simulation use the same ground heights. The survey tries deck,
through and deep trusses, arches on cliff bolts, beams on piers and cable-stayed
bridges. Trusses can use Pratt, Howe, alternating or X bracing. Each design runs
in the same simulation. Members above 85% of their strength
become steel, very lightly loaded steel goes back to wood, and the design counts only
when it carries the vehicle with every member under 95%. A river with no such
bridge is thrown away and the next one is tried.

Some rivers reserve a shipping channel below the road. Others have a 4 m building height
limit or an unrestricted span. The survey also tries wide-panel, bowstring and
single-tower designs on these rivers. Both the survey and the editor enforce
the marked clearance.

Opening the game on a free river surveys a fresh procedural one during startup. Original
links, including `#easy-v2-check0`, keep the same river, budget and building
rules. **New river** draws from 192 pre-surveyed layouts and generates a fresh
v3 seed for its water level, build depth and scenery. The browser prepares the
whole collection before play. Every layout includes at least two different
designs affordable on Hard. [The catalog generator](tools/bake-rivers.mjs)
drives each design across the river at its highest waterline. Run
`node fun/bridger/tools/bake-rivers.mjs` to reproduce the shipped collection.

The cheapest proven design sets the budget: **Easy** gives 50% more than it costs,
**Medium** 25% and **Hard** 10%. The river depends only on the seed, so changing
difficulty keeps the river and changes the budget. The prepared designs include Warren
trusses with alternating two-panel triangles, bowstring trusses with arched ribs
and hangers, and cable fans from a single bank tower. Each click compares the
affordable designs that have crossed and favors a different arrangement of
members from the last few drawings. The survey's proof bridge is always available.

Suspension bridges are not among the generated designs: on a 2 m grid the main
cable can't be shaped tall and smooth enough to hold a stiff road without stretching
it. Players can still try one.

## Looks

Each river's seed selects one of thirteen gouache landscapes. Valley, Mesa, Snow,
Night, Forest, Sandstone, Night desert and Night city each have a new panorama and
painted terrain. Five more landscapes are available:

| World | Preview on the same river |
| --- | --- |
| Desert | [Sunlit mesas and cacti](index.html?theme=desert#easy-browsercheck) |
| Meadow | [Rolling wildflower fields](index.html?theme=meadow#easy-browsercheck) |
| Tropical Island | [Palm-lined coast](index.html?theme=tropical-island#easy-browsercheck) |
| Jungle | [Tropical canopy](index.html?theme=jungle#easy-browsercheck) |
| Canadian Forest with a Lake | [Boreal lakeshore](index.html?theme=canadian-forest#easy-browsercheck) |

The bridge has two sides: a far truss, cross-beams and a railing behind the lane, the near
truss in front of it. Trees, bushes, reeds and boulders are painted at load time by
[`js/flora.js`](js/flora.js) to suit each world. Vehicles smoke and raise dust, broken
members throw splinters, and headlights and lamps come on at night.

River mist drifts between the banks. Hawks circle the valley, leaves fall in
the forests, snow blows across the glacier and a plane crosses the city skyline.
Dust devils turn over the desert floor,
butterflies flutter above the meadow and fireflies blink in the jungle. Other
worlds have clouds, flocks, stars and meteors. The scenery and water animations
respect the system's reduced-motion setting.

Each river reflects its own landscape, the bridge and the passing vehicle.
Ripples break up the reflection near the surface, and the riverbed shows
through the shallows. A falling vehicle sends waves out from its point of impact.
The game loads the artwork for every world, prepares the sounds and paints
the first river before opening the editor.

The exposed banks show layers of soil and rock that deepen toward the riverbed.
After a crossing, two lights travel along the bridge from opposite banks. When they
meet, the deck and its supports glow gold and launch confetti and curling streamers.
The vehicle keeps driving up the far bank as its engine fades. The results card
opens once the rear bumper or last wagon has left the screen. With reduced motion
enabled, the bridge gets a steady gold highlight.

## Sound

[`js/sound.js`](js/sound.js) uses Web Audio for the construction and vehicle sounds.
Wood takes a short double knock, steel rings after the bolt seats, and a cable
makes a soft, short pluck. Longer members have a lower pitch. A straining joint
creaks before it gives way. The car and diesel truck change engine tone on a
slope, the locomotive chuffs, and each axle sounds as it rolls onto a new deck
piece. The vehicle moves across the stereo field, with a short echo from each bank.
Bus, convoy, rocket hauler and bicycle have their own engines or freewheel, and every vehicle
sounds its horn, whistle or bell as it sets off. The river, wind and earthquakes are heard
only during a crossing; the builder stays silent between actions.
When a vehicle hits the water, a stereo splash plays at the point of impact.
Its pitch and level follow the vehicle's mass and entry speed. [Recording credit](assets/CREDITS.md#water-impact)

## Checks

```sh
node fun/bridger/tests/mission-check.mjs   # legacy missions and all 192 pre-surveyed layouts
node fun/bridger/tests/journey-check.mjs   # proofs for all three stars on every Journey level
node fun/bridger/tests/browser-check.mjs   # plays it in Chromium on a desktop and a phone
```

All three run in `npm test`.
