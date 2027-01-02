# The people of the games

One set of people for every game under `fun/`: the spectators of Rally Atlas,
of Alpenslide and of Alpen. A game places them and says what they watch; who
each one is, what they wear and how they cheer is decided here.

| File | What it is |
|---|---|
| `models.js` | The packed meshes: two cuts of trousers, six tops, six faces, six heads of hair, shoes, a cap, a knitted hat, a hood and a rucksack, each in full and in a plain form for the distance. Written by `tools/people.py`. |
| `folds.webp` | The folds of all the clothes as one normal map, with their shade in blue. |
| `figures.js` | Puts a person together, with what they may carry (a telephone, a camera, a flag, an umbrella), and holds the shaders that pose, dye and animate them. |
| `crowd.js` | Stands people for a game: `standCrowd` for those who stay put, `peoplePool` for those the game puts down anew each frame. `whoIs(number)` is one person. |
| `tools/` | `people.py` and `human.py`, which model everybody in Blender. |

## Using them

    import { FOLDS } from '../../shared/people/figures.js';
    import { standCrowd } from '../../shared/people/crowd.js';

    const folds = new THREE.TextureLoader().load(FOLDS);
    folds.colorSpace = THREE.NoColorSpace;
    const crowd = standCrowd(THREE, {
      groups: [[{ x, y, z, facing }, ...], ...],      // each list is drawn and hidden together
      uniforms: { uTime: seconds, uCar: watched },    // watched.value: a Vector4, the place and (w, 0 to 1) the speed of what they watch
      folds, cold: true,                              // down jackets, gloves and knitted hats
      wrap: (material, depth) => ...,                 // the game's own light, around what the materials do to their shaders
    });
    scene.add(crowd.group);
    crowd.detail(camera.position);                    // every frame: full figures close by, plain ones beyond

## People who move

`actor` (crowd.js) is one person moved by a game's own skeleton: Alpen's
rider and the other skiers on its piste are these, under their helmets,
gloves and boots.

    const body = actor(THREE, { who: 7, hide: { hands: true, shoes: true, head: true, hats: true }, folds });
    parent.add(body.mesh);
    // every frame, for each bone of RIG.bones:
    body.bones[i].copy(whereThatPartIsNow).multiply(fromTheModelAtRest);

`RIG.joints` says where each of the eleven bones turns in the model at rest
(pelvis, chest, head, two bones to an arm and to a leg). `hide` leaves out
what the game draws itself. `body.wear({ jacket, trousers })` changes the
colours; a `uSnowed` uniform packs snow onto the cloth.

Every function takes the game's own three.js first, so a page with an import
map and a test in Node can both use them. People face +z and stand on y = 0,
1.79 m tall before their own size is applied.

Heads turn after what is watched; as it comes past at speed people clap, wave,
film and jump, each in their own way, and step back if it comes through the
barrier. Rally Atlas also seats them at tables and leans them out of windows
(`fun/rally/world/crowd.js`).

## Rebuilding

    pip install bpy pillow && pip install --no-deps anny
    python fun/shared/people/tools/people.py

It takes about a minute. It hangs each garment around a body, lets Blender's
cloth solver drape it and bakes the folds. The Vietnamese faces and the palm
leaf hat go to `fun/rally/world/regions/vietnam/faces.js`.

Alpenslide's slider (`fun/alpenslide/data/rider.glb`) is the same MakeHuman
base mesh with MakeHuman's own skeleton and skin weights, in a speed suit,
built by `fun/alpenslide/tools/models/slider.py`. Its ragdoll needs those
joints, so it stays its own model.
