# Bridger art

Bridger's panoramas, terrain textures and vehicle art were generated for the game
using Codex image generation in November 2026, then prepared as WebP assets.

## Painted worlds

Each world has a native 1774 × 887 gouache painting. The original panoramas
served as composition and palette references. The new paintings use defined
silhouettes, fine pencil accents and clear middle-distance detail. The WebP
files preserve the generator’s native dimensions. Each camera crop follows the
painted skyline and keeps a landmark visible on narrow screens.

| File | Prompt subject |
| --- | --- |
| `sky-valley.webp` | Summer alpine valley with sunlit limestone and open pasture |
| `sky-mesa.webp` | Sienna mesas fading into violet twilight |
| `sky-snow.webp` | Blue glacier, snowy alpine peaks and an open winter sky |
| `sky-night.webp` | Moonlit alpine landscape in petrol blue and silver |
| `sky-forest.webp` | Misty green woodland with layered broadleaf and spruce canopies |
| `sky-sandstone.webp` | Daylit canyon with weathered red sandstone |
| `sky-dunes.webp` | Moonlit desert with mauve and silver dune crests |
| `sky-city.webp` | City lights and a waterfront beneath a deep blue evening sky |
| `sky-desert.webp` | Daylit Sonoran desert, pale turquoise sky, sandstone mesas, dunes and saguaros |
| `sky-meadow.webp` | Summer sky over rolling wildflower fields dotted with daisies, buttercups and trees |
| `sky-island.webp` | Tropical island coast with palms and a lagoon |
| `sky-jungle.webp` | Layers of tropical jungle canopy |
| `sky-lake.webp` | Canadian conifer forest surrounding a lake |

## Terrain and vehicles

The eight 768 × 768 `rock-*.webp` tiles depict alpine schist, sandstone at
twilight, frosted granite, moonlit slate, woodland loam, terracotta sediment,
compacted desert sand and urban embankment aggregate. Each prompt specified
fine, evenly distributed brushwork and tileable edges. The renderer colours
the painted texture for each world and shades it with depth.

The 1024 px `car.webp`, `truck.webp`, `loco.webp` and `wagon.webp` are
side-on, wheel-less bodies with transparent backgrounds. The independent
256 px `wheel-road.webp` and `wheel-rail.webp` paintings turn at each axle.

`bus.webp`, `rocket.webp`, `car-blue.webp` and `car-yellow.webp` were drawn for this game
by [`tools/vehicle-art.mjs`](../tools/vehicle-art.mjs): the bus and the rocket hauler as
vector shapes with a brushed finish, the two cars as recoloured copies of `car.webp`.
No outside material was used. The bicycle is drawn in code.

The game card shows a frame from the Journey level Rocket Road.

## Water impact

`splash.mp3` is Fission9's stereo recording of a rock hitting a creek. Bridger
adjusts the playback rate and level to the vehicle and its entry into the water.
[Original recording](https://freesound.org/people/Fission9/sounds/583348/) ·
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

## People

The `person-*.webp` sheets and the rider in `cyclist.webp` were rendered for the
game from the [Microsoft Rocketbox avatar library](https://github.com/microsoft/Microsoft-Rocketbox)
and its motion-captured animations, with the raised arms, the hands on the head
and the pedalling posed on the same skeletons. Each person's sheet has 13 frames
to a row at 100 px per metre: 14 watching, 24 cheering and 13 shocked. The
cyclist's has 24 crank angles of the half behind the bicycle frame, then 24 of
the half in front of it. The bicycle is drawn in code.

Rocketbox is Copyright (c) 2020 Microsoft, under the MIT License:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
