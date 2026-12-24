# Ashline visual direction

These instructions apply to Ashline and all files under `fun/ashline/`.

## Style and atmosphere

The playable races are **Organics** and **AI Unity**. Organics combines humans and alien infantry with clunky utilitarian machinery inspired by 1960s industrial and Soviet equipment. Make its age apparent in the major shapes: bulbous cast turrets, rounded truck cabins, broad fenders, cylindrical tanks, domed housings, arched industrial roofs, exposed pipes, analog communications equipment, practical cranes and substantial running gear. It should look round, heavy, obsolete and mechanically serviceable. Use restrained wear that preserves bright faction armor and clear silhouettes. AI Unity uses robots instead of soldiers, intricate technical assemblies, segmented machine bodies, precision walker joints, and distinctive automated architecture. The races need different silhouettes and materials at normal zoom, not only different names or paint. Keep larger mechanical relationships readable when zoomed out. Friendly/hostile faction paint and square/diamond ownership badges remain independent of race. All designs are original; use industrial references rather than copied franchise assets or insignia.

Ashline is an original 2D military science-fiction RTS set on a desolate volcanic frontier. Units and buildings use smooth, refined military-miniature sprites: functional machinery, broad armor plates, graphite mechanisms, clear faction paint, sparse amber work lights, and controlled bevel highlights. Use enough texture resolution for the actual unit size and high-density displays, with smooth contours and restrained mechanical detail. Major shapes must remain clear at minimum zoom. Avoid pixel-art blocks, high-resolution photographic noise, tiny rivets, dense scratches, and detail that becomes blur when reduced. Friendly forces use bright ivory armor with cobalt panels; enemy forces use broad crimson armor with pale warm highlights. The mood is rugged, tactical, and atmospheric, with original branding and designs.

Use a fixed, mostly overhead orthographic camera: approximately 80% top view and 20% side view. Roofs dominate, while shallow visible side walls give objects height and variety. Keep this camera angle identical for every unit, facing, and animation frame. Turning changes a unit's heading on the ground plane; it must never tilt the camera, expose a side-on profile, or switch to a different elevation. Avoid a completely flat vertical view in the final rendering.

Align buildings with the world grid. Keep side depth and short cast shadows consistent in screen space as units turn. Use soft, nearly diffuse roof lighting and restrained ambient occlusion; strong baked directional shadows must not rotate with a sprite. Maintain common physical scale and stable body anchors through a full rotation and between animation frames.

All units and buildings cast soft silhouette shadows toward the lower right, with one fixed light source from the upper left. Larger structures cast longer shadows; construction shadows grow with completion. Keep shadows on the ground beneath other objects and selection indicators. Concealed enemies and remembered enemy silhouettes must not cast live shadows that reveal their current state.

Every unit has eight separately generated views in `assets/generated/directions/`, ordered east, southeast, south, southwest, west, northwest, north, northeast. Infantry has a second set of eight walking poses. Choose the closest view while rotating or moving; keep continuous simulation headings. These sources already contain the fixed shallow camera projection and visible side geometry: do not rotate the body image, project it again, or extrude another side wall. All views must share the same camera, physical scale and body anchor, with distinct front and rear surfaces. Normalize unit sources at 64–128 pixels and buildings at 80–208 pixels. Extract complete isolated silhouettes with padded cell bounds so off-grid barrels remain intact without including a neighboring sprite. Use high-quality filtered normalization and smooth final sampling for battlefield sprites, portraits, and production previews. Keep shadows directed lower-right at every heading, attached effects aligned with the chosen view, and hauler cargo inside each view's empty hopper. Keep cargo variant caches bounded. Terrain, fog, light effects, and soft shadows retain their separate rendering.

Keep high-resolution directional unit masters in `assets/generated/directions/` for editing and provenance. The game loads only the lossless, normalized 64–128-pixel unit frames in `assets/prepared/units/`; rebuild them with `tools/prepare-unit-atlases.mjs` after changing source art, normalization, friendly paint, or hopper bounds. Preserve the manifest's exact draw scales and prepared cargo polygons. Never normalize or tint the friendly pixels again at runtime. Enemy tinting and shadows are derived from the prepared frames. The native maximum zoom and existing high-density portraits determine the unit resolution budget; larger source masters must not be fetched during gameplay.

The original ash environment consists of charcoal/taupe ash, basalt, slate dust, fractured rock, subdued rust deposits, and luminous mint mineral crystals. Skirmishes also offer jungle, desert and tundra independently of the terrain profile. Use subdued olive jungle floors and foliage, dusty ochre desert sand and scrub, and cool slate tundra with restrained frost; keep all backgrounds darker and less saturated than faction armor. Match plants, stones, boulders and debris to each environment, with deterministic placement and cached artwork. Preserve terrain collision, mineral access, base clearings, guaranteed routes and fog safety. Old saves without an environment retain ash. Surface detail should remain quiet enough for armies to read immediately. Keep unit and building proportions grounded and major equipment recognizable. Avoid cartoon proportions, vector-icon simplification, low-poly facets, thick ink outlines, excessive bloom, or pervasive neon lighting.

Relief comes from the simulation's seeded value noise, never from per-tile randomness: coherent ridge walls with gaps, mesas, sunken basalt basins (terrain type 2), a broken plateau ring around each base, open bowls around mineral fields, and mirrored boulder outcrops. Impassable rock must read as raised ground at every zoom: a lighter plate a few levels above the ash, an upper-left rim light, a short lower-edge wall, and a soft lower-right foot shadow, with boulder props concentrated on formation edges. Basalt reads as a slightly sunken, cooler and smoother plate with fine joint seams; it stays passable and must keep ivory and crimson units readable. Haul ruts only cross open ground. Keep the relief point-symmetric about the map centre so both bases face the same terrain, and never leave a sealed pocket of thirty or more tiles.

Ashline has no lava. The Burn left rock, basalt and ash, not open fire: volcanic relief is raised rock (ridges, mesas, basalt dikes and fault scarps) and sunken basalt. Terrain type 3 is retired, and older saves load their lava as rock.

Deadwood adds botanical variety without overtaking the military silhouettes: bare broad-crowned hardwoods, charred conifers, twisted wind-bent trees, ash-bleached forked snags, hollow stumps, and fallen trunks. Use dry taupe, muted grey-brown, graphite char, and small ochre splinters; bleached bark stays darker than ivory unit armor. Keep branching open and substantial enough to read at minimum zoom. Source crowns are overhead layers, prepared with the same fixed shallow projection as unit roofs; never rotate the camera or turn these props into tall side-elevation portraits. Scatter individual trees randomly across open ground with seeded positions and varied silhouettes. Give roots a clear obstructed footprint while keeping mineral access, guaranteed routes, and base construction clearings open. Older saves retain their original rocky groves. Soft shadows fall lower-right. Canopies may fade for visible units behind them; concealed units must never affect tree opacity.

Minerals form loose irregular patches with gaps, small satellite deposits, and varied outlines. Avoid identical dense circular clusters or rigid rows. Preserve readable mint crystal silhouettes and comparable resource quantities and access for both teams. New layouts are seeded; saved mineral positions and depletion stay unchanged when loading.

Expansion deposits also use blue crystals and dense red crystals. Red deposits contain twice the credits and extract twice as quickly; all mineral colors feed the same credit economy. Keep red minerals pink-red with pale crystal highlights, clearly separate from broad crimson military armor. Blue minerals use icy blue highlights, distinct from cobalt faction panels. Cargo and refinery hoppers reflect delivered mineral types; old saves retain mint deposits. Terrain profiles (rift, basin, highlands, ember (shown as Fault scarps), steppe, deadwood and crown) change coherent relief and resource placement while keeping mirrored access. New maps offer 144×112, 192×144, 224×168, 256×192 and 320×240 tiles; skirmish selections default to Random, resolved independently from the sector seed. Each new sector draws its base layout from the seed: the bases face each other across the centre on a random bearing, and the opening base turns to face its own advance. Place anything relative to a base through `basePoint` (or turn an authored offset with `frameOffset`), never by a fixed compass direction; saves without a layout keep the original fixed bases.

Crater floors (terrain type 5) are passable and give units 15% cover from direct fire, but cannot support construction. Rockets and siege blasts bypass that cover. Render broad shallow depressions with broken rounded rims, quiet floors and consistent upper-left lighting, distinct from raised rock and sunken basalt. Craters must preserve mineral access, start clearings and guaranteed routes. Their placement and mirrored geometry are seeded, with no animated behavior hidden under fog.

## Palette

Use the existing palette as the reference; textured materials may vary naturally with wear and lighting.

| Role | Reference |
| --- | --- |
| Deep background | `#111b20` |
| HUD panels | `#142027`, usually translucent (`#142027ed`) |
| Primary text | Soft ivory `#dbe4de` |
| Secondary text | Muted blue-grey `#97acb1` |
| Controls and selection accents | Pale cyan `#8dccca` |
| Fine HUD borders | `#8bb0b32e` |
| Friendly faction paint | Bright ivory armor, cobalt blue panels and square insignia `#2d7cf2`, ice highlights `#dcf1ff` |
| Enemy faction paint | Broad crimson armor and diamond insignia `#d8344c`, pale salmon highlights `#ffd8d5` |
| Resources and work lights | Amber `#d9a764` |
| Warnings | Warm orange `#e29677` |
| Ground material | Low-contrast charcoal/taupe, around `#46443e` |
| Unit armor and machinery | Faction armor over dark graphite mechanisms; preserve visible wear and edge highlights |
| Mineral deposits | Pale luminous mint crystals, grounded in dark rubble |
| Deadwood | Dusty taupe and grey-brown bark, graphite char, restrained ochre splinters |

Reserve saturated color and strong highlights for meaningful signals. Faction ownership is one of those signals: do not reduce enemies to the same ivory armor with tiny differently colored stripes. Apply crimson across the major armor surfaces of every enemy unit and building, including portraits, production previews, idle facilities, and all cargo levels. Keep dark mechanisms, amber lamps, and mint minerals in their original materials. Friendly ivory stays lighter than enemy armor in grayscale; blue squares and red diamonds provide an additional shape cue independent of color. Keep faction markings distinct from mineral glow.

## Mandatory unit readability

**Units must be very distinct visually, both from one another and from the background, so players can identify their type, facing, and faction at a glance. Gameplay readability takes priority over decorative realism.**

- Give every class a unique silhouette, proportions, and major equipment shapes. Recognition must work without selecting the unit, reading its label, or relying on color alone.
- Preserve clear brightness and edge separation between units and terrain. Keep ivory and crimson armor readable against dark ground; use controlled edge highlights, contact shadows, or subtle outlines where needed. Weathering must not camouflage a unit into the ash.
- Keep identifying features large enough to survive gameplay scaling. Distinct wheels, tracks, weapons, and cargo silhouettes matter more than small surface details. Use broad contiguous armor and faction-color patches, substantial weapon barrels, and a few large cargo crystals. Infantry must remain recognizable at the smallest supported gameplay zoom. Judge the actual small sprite first, before any enlarged contact sheet.
- Use faction paint and team indicators consistently across sprites, portraits, and the minimap. Unit classes must still be distinguishable in grayscale.
- Selection rings and health bars supplement an already readable sprite. Unselected units must remain easy to find.
- Dust, smoke, explosions, mineral glow, and environmental decoration must not obscure unit identity for sustained periods. Contrast aids must respect fog of war and never expose concealed enemies.

| Unit | Required identifying features |
| --- | --- |
| Rifle squad | Clear human silhouette, separated legs, helmet/shoulder armor, and carried rifle |
| Rocket infantry | Human silhouette with a broad shoulder launcher, thick tube extending beyond the body, and spare rocket pack; visibly heavier equipment than rifle squads |
| Recon rover | Compact, agile four-wheel buggy; visible tires, small roof gun, sensor antenna |
| Vanguard tank | Broad, heavy tracked hull; distinct central turret and single cannon |
| Siege crawler | Elongated tracked chassis, oversized long gun extending beyond the hull, exposed siege machinery |
| Shard hauler | Bulky six-wheel industrial truck, asymmetric cabin, obvious mineral hopper and collection teeth; no weapon turret |
| Field engineer | Compact tracked support chassis, offset cabin, substantial articulated maintenance boom; no weapon |
| Nexus construction vehicle | Large unarmed tracked transport with a rounded cabin, folded communications dish, and packed base machinery; AI Unity uses an angular articulated carrier with a segmented array |
| Pike striker | Fast elongated six-wheel hull, paired autocannon barrels and central weapon mount; lighter and narrower than the tank |
| Kestrel gunship | Aircraft, always drawn above everything on the ground with a detached cast shadow: tapered glazed hull, two ducted rotors on stub wings, twin tail; AI Unity's Seraph is an octagonal core between four drive rings with twin prism lances. No tracks, dust or ground contact |
| Leviathan (capital ship) | A riveted flying ironclad about four tiles long on four ducted rotors: blue gun deck with three twin turrets, glazed bridge, twin funnels, side sponsons; AI Unity's Archon is a hexagonal crown on six drive rings around a cyan prism, with a spinal lance and three lance turrets. Casts a wide detached shadow |

Buildings also need recognizable functional silhouettes: nexus communications equipment, reactor cylinders, refinery conveyor/hopper, barracks garrison, foundry garage, standalone rail sentry, and a raised rocket tower with paired missile pods on a broad pedestal. Rocket towers occupy two tiles per side; their missile battery must remain distinct from the smaller rail sentry's single barrel. Defensive weapon assemblies rotate toward the acquired target while their grid-aligned foundations stay fixed. Use the simulation heading for the weapon, recoil and muzzle effects; keep side depth and ground shadows fixed in screen space. Remembered enemy weapons retain their observed heading.

The two-tile Signal laboratory has a broad circular research chamber and sensor apparatus; the two-tile Grid capacitor has four large storage packs and graphite bus bars. Show laboratory and local upgrade progress only while a project is active. Capacitor indicators show actual stored energy; power shortages dim operating lights and add small amber warning marks. Stored reserves bridge shortages before defenses shut down. Keep these operational states frozen for remembered enemy buildings.

Walls are common defensive structures for both races, built as connected one-tile segments. Keep their low armor parapets, visible joins, construction states and lower-right shadows consistent with neighboring buildings. Drag previews show every planned segment and the affordable cost; diagonal lines remain solid rather than leaving traversable corner gaps. Walls remain attackable, repairable and sellable. Do not let a hidden neighboring enemy wall change a remembered wall’s connections or shadow.

Operational visuals must reflect the simulation. Show the current queued unit inside its production bay, with assembly advancing alongside progress. Idle production bays are empty, dim, and still. Refinery cargo, conveyors, and processing exhaust run only for delivered minerals; training a hauler is a separate activity. Empty haulers have a visibly hollow dark hopper, partial loads reveal increasing mint cargo, and full loads fill the bed. Cargo drains during unloading. Preserve the same body silhouette, camera, and anchor across all cargo levels. Previously seen enemy facilities retain their last observed state under fog, without revealing later changes.

## Interface and effects

Keep the battlefield dominant. Use compact translucent charcoal panels, thin borders, restrained cyan highlights, Space Grotesk text, and monospace telemetry. Production is collapsible; selection controls are contextual. Mobile layouts must retain readable labels and usable touch targets without covering the main action.

Building selection exposes repair and sell controls with clear cost/refund information. Repair must communicate active work and waiting for credits, stop at full health, and preserve its state through saves. Show the immediate sale refund including paid production queues; explain the command nexus restriction and retained refinery hauler value in the same compact panel. Building actions must not appear for unit selections.

Group move and attack-move orders gather scattered units into a compact army around the clicked point. Preserve roughly their left/right and front/back ordering, without preserving the original gaps or rigid formation. Reserve distinct nearby positions with enough clearance for late arrivals to pass between parked allies. Repeated orders for the same group keep those destinations stable; changing the selection can regroup it. Units retain their own movement and turning speeds, with local Boids separation, alignment and cohesion, detours, speed matching and temporary yielding to prevent clogs. Keep static obstacles and ordinary open-ground body spacing solid; temporary pair-specific friendly passing is reserved for otherwise impassable narrow lanes.

A quick right-click gathers a compact flock. Holding and dragging the right mouse button previews the source formation around the destination, rotating freely through 360 degrees. Releasing commits that preserved, rotated layout and final facing. Capture source offsets when the gesture starts so the preview remains stable while units move. Preserved layouts can share travel and turning limits; normal compact rallies use each unit's own pace. Canceling the gesture must not issue an order. Mobile taps remain compact rallies.

Movement follows direct open routes, pruning unnecessary grid waypoints while preserving exact destinations, solid corners, and deterministic save continuation. Units may rotate and move at the same time: forward travel follows the current body heading, with bounded steering and braking for sharp or obstructed turns. Avoid sideways sliding and repeated stop-turn cycles on clear routes. Combat aiming remains responsive.

Military units have a saved idle stance: Guard by default, or Defend. Guard holds its exact position and fires at the closest currently visible enemy in firing range; idle guards never yield to traffic. Defend behaves like Guard unless an enemy fires on it, then may pursue that visible attacker while staying within one firing-range radius of its original idle position. Keep that origin fixed throughout pursuit and return there when retaliation ends. Player commands always take priority and suppress retaliation; Defend resumes only after the command finishes, with a new origin and no stale attacker. Unarmed units have no military stance controls. Selected military units show subtle translucent circles at their actual firing range.

Selected units show individual assigned destination brackets and restrained route segments through currently visible ground. WASD and arrows pan the camera; pointer edges and corners scroll it. Q issues attack move, M patrols, Shift queues a waypoint, H stops units. All zoom inputs use five fixed levels with a native-resolution maximum; preserve these controls and snap older saved zoom values on restoration.

Use brief, directional combat effects and restrained industrial animation: muzzle flashes, shells, recoil, tracks, steam, and work lights. Show unexplored territory as concealed and previously explored territory as dimmed; preserve the distinction from currently visible terrain.

Unit ranks use three small fixed-screen chevrons beneath the sprite: subdued grey slots for unearned ranks and restrained warm gold for earned ranks. A blue square for friendlies or red diamond for enemies sits beside the chevrons on the same compact dark plate. Keep all three ranks and the team shape legible at minimum zoom, independent of unit heading and beneath the body silhouette. Buildings carry a small matching team badge; minimap markers use the same colors and shapes. Draw live indicators only for living friendly or currently visible enemy entities; remembered building badges dim under fog with their last observed silhouettes. Fog must never expose a hidden unit or promotion. Assigned friendly units also display their exclusive control-group number beside the rank plate, independent of zoom and heading. The contextual selection panel uses one compact rank/kills/bonus line for a single unit. Mixed groups and buildings must not inherit the first unit’s rank or health as a group statistic.

Rocket infantry walks and trains as infantry, without vehicle tracks or assembly gantries. Rockets have a readable ivory missile body, brief amber exhaust, a restrained smoke trail, and an impact burst. Their trails and targeting must respect current visibility; never reveal a concealed launch site or hidden target movement.

### Light and weather

The sky multiplies the finished battlefield by an ambient colour and adds lamp light back. Night stays above about half brightness, and lamps are small, warm (Organics) or cool white (AI Unity), so ivory and crimson armor always read. Only things the player can currently see may emit light. Weather is drift over ground in current vision: thin veils, sparse particles, no flat overlay strong enough to hide a unit, and no effect on any rule. Derive both only from the sector seed and simulation time.

### Relays and support

Relay sites are public; ownership is the player's last sighting, drawn as cobalt squares or crimson diamonds on the plinth and as hexagons on the tactical map. A relay under fog holds still. A support call by the rival may show only on ground in current vision. Ground circles use the existing languages: cyan for the player's own calls, amber for the player's strike, warm orange for a hostile one. Salvage left in a wreck is one small amber glint, never a ring or a label, and shows only in current vision.

## Review visual changes in context

Inspect changed art in the running game at normal and minimum zoom, on desktop and mobile. Check both factions, a complete smooth turn including angles between the eight compass headings, idle/moving frames, mixed groups, and units beside rocks, buildings, and bright minerals. Verify that roof-to-side proportions and the direction of visible side depth stay consistent throughout rotation. Compare silhouettes and grayscale readability as well as color. Reject clipped weapons, unstable scale, drifting anchors, chroma-key halos, or units that disappear into terrain.

Use `assets/generated/ASSETS.md` for asset references and generation prompts, `assets.js` for sprite preparation, `render.js` for battlefield rendering, and `ashline.css` for HUD tokens. Keep future assets consistent with this direction and update provenance when replacing generated art.
