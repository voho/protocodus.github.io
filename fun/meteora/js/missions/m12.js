/* Special operation — Lightning Rod. Carry a storm home by hand.

   The run to the rally point drained the Perpetua's capacitors, and nothing
   in the belt can fill them in time but the Kalavryta front: a cloud that
   has been charging itself for a thousand years. The Mule Amphora holds the
   cells at its edge. Lantern One flies the conductor: it goes where the
   cloud is gathering, lets the lightning hit it, and takes the charge back
   to the Amphora before anything else touches it (storm.js, the rod).

   The same charge kills a Harrow that comes close, so every one thrown is
   one not delivered. Then a Warden arrives that feeds on the storm: guns
   alone cannot hold its shields down, a thrown charge does,
   and silences its guns for a few seconds.

   It is a special operation, outside the campaign's ten missions: it opens
   once Mission 6 is won and falls, in the story, before the line is cut. */

import { defineMission } from '../mission.js';
import { belt } from './belt.js';
import { at, dir, onDeath, protect, wave } from './kit.js';

const AMPHORA = [0, 0, 0];
const START = [300, 260, 1500];
const NEED = { recruit: 6, pilot: 9, veteran: 10, ace: 12 };

export default defineMission({
  id: 'm12', number: 0, special: true, after: 'm06', title: 'Lightning Rod', location: 'The Kalavryta front', dateline: 'Day 32',
  field: belt({ spawn: START, density: 0.3, landmarks: 4, clear: [{ pos: AMPHORA, r: 900 }] }), fieldSeed: 1212, seed: 1212, par: 420, env: 'front', storm: { rod: true },
  start: { pos: START, forward: dir(START, AMPHORA), speed: 70 },
  area: { centre: AMPHORA, radius: 6000 },
  models: ['fighter', 'freighter', 'interceptor', 'talon', 'warden', 'drone'],
  music: 'tension',
  recommend: {
    hull: 'swift', primary: 'needle', secondaries: ['hornet'], reactor: 'forge',
    why: 'A strike waits five seconds for you and no longer. The Swift reaches the most of them, and a Forge keeps its afterburner burning.',
  },
  needs: { speed: true, fighters: true },
  briefing: {
    stages: [
      { text: 'The run here drained our capacitors, and without them the Perpetua cannot fold. The Kalavryta front has all the charge we need. It is lightning, so somebody has to go and get it.', focus: AMPHORA },
      { text: 'Okonkwo has wired your hull as a conductor. Where the cloud gathers, be there when it strikes. The rod holds three charges. Bring them to the Amphora and she takes them from you.', focus: START },
      { text: 'A charge jumps to the first thing it can reach. Pass close to a Harrow and it dies, and the charge is gone. Spend them only when you have to.', focus: AMPHORA },
    ],
  },
  map: {
    extent: 7000,
    icons: [
      { kind: 'player', pos: START, label: 'Lantern' }, { kind: 'capital', pos: AMPHORA, label: 'Amphora' },
      { kind: 'unknown', pos: at(AMPHORA, 320, 3200), label: '?' },
    ],
    routes: [],
  },
  objectivesPreview: [
    { text: 'Carry lightning to the Amphora' },
    { text: 'Protect the Amphora' },
    { text: 'Deliver three charges at once', bonus: true },
    { text: 'Keep the Amphora\'s hull above half', bonus: true },
  ],
  debrief: {
    won: 'The Amphora came home with her cells full and her paint burnt off. The Perpetua can fold again. The Warden that came for her was drinking the same storm through a mast on its back, and Okonkwo has put its picture next to a drawing from our own stores. She has asked the Commander for an hour, and for the door to be shut.',
    lost: 'The cells went with the Amphora, and the front keeps its lightning. The Perpetua waits at the rally point, dark, for somebody to find her.',
  },

  setup(m) {
    m.wing('kestrel', 2, { names: ['Saint', 'Wren'], tags: ['lantern'] });
    const amphora = m.spawn('mule', { team: 0, pos: AMPHORA, forward: [1, 0, 0], name: 'Amphora', objective: true, tags: ['convoy'], hullScale: 1.6 });
    m.world.storm.rod.bank = amphora.id;
    m.nav('amphora', 'Amphora', AMPHORA, { r: 300 });
  },

  *script(m) {
    const w = m.world;
    const amphora = w.byId.get(w.storm.rod.bank);
    const need = NEED[m.diff.key];
    let banked = 0, thrown = false;
    m.objective('charge', 'Carry lightning to the Amphora', { count: { n: 0, of: need } });
    m.objective('amphora', 'Protect the Amphora');
    m.objective('trio', 'Deliver three charges at once', { bonus: true });
    m.objective('hull', 'Keep the Amphora\'s hull above half', { bonus: true, passOnWin: true });
    protect(m, amphora, 'amphora', 'The Amphora was destroyed.');
    m.on('shipHit', ev => { if (ev.id === amphora.id && amphora.hull < amphora.maxHull / 2) m.fail('hull'); });
    m.on('rodBanked', ev => {
      banked = Math.min(need, banked + ev.n);
      m.progress('charge', banked, need);
      if (ev.n === 3) { m.complete('trio'); m.flag('trio', true); }
      if (banked === need) m.complete('charge');
      else m.say('mule', ev.n === 3 ? 'Three at once! Every light on the ship just came on!' : ['Cells climbing. Keep them coming, Lantern.', 'We have it. That one made my teeth ring.', 'Charge aboard. Nobody touch the rail.'][banked % 3]);
    });
    m.on('rodGrounded', () => {
      if (thrown) return;
      thrown = true;
      m.say('okonkwo', 'It went to earth through the Harrow. Effective, but that one was ours.');
    });

    yield m.say('doukas', 'Lantern, Perpetua. The Amphora is on station. Bring her a storm.');
    yield m.say('okonkwo', 'The cloud gathers for five seconds before it strikes. Be inside when it does. I am nearly certain you will not feel it.');
    m.hint('Fly into the gathering light and be there when the ring closes. {boost} gets you there.', 12);
    yield m.until(() => w.storm.rod.charge > 0, 60);
    if (w.storm.rod.charge) {
      yield m.say('saint', 'Lantern, you\'re glowing. Is that good? Tell me that\'s good.');
      m.hint('Take it to the Amphora, or stay out and catch up to three.', 9);
    }

    // They have come for the same lightning.
    yield m.until(() => banked >= 1, 40);
    m.music('combat');
    wave(m, 'thorn', m.n(3), at(AMPHORA, 320, 2600, 300), { toward: amphora, prefer: 'convoy' });
    yield m.say('wren', 'Thorns, coming out of the cloud! They want the Amphora!');
    m.thread((function* () {
      for (;;) {
        yield m.wait(38);
        if (m.done('charge')) return;
        if (m.alive('wave') < 3) wave(m, 'thorn', m.n(2), m.offscreen(amphora, 2400), { toward: amphora, prefer: 'convoy' });
      }
    })(), 'raiders');

    // And one that lives on it.
    yield m.wait(20);
    yield m.until(() => banked >= need / 2, 60);
    wave(m, 'talon', m.n(2), m.offscreen(m.player, 2300), { toward: m.player });
    yield m.say('saint', 'Talons! They can see you glowing from the other side of the cloud!');
    yield m.wait(15);
    yield m.until(() => banked >= need - 3, 90);
    const from = at(AMPHORA, 215, 3000, 250);
    const [warden] = m.group('warden', 1, from, {
      team: 1, toward: amphora, spread: 0, name: 'Stormdrinker', tags: ['kill'], objective: true,
      helm: { path: [from, at(AMPHORA, 215, 850, 160)], speed: 45, then: 'hold' },
    });
    // The storm never stops feeding it: no lull to wait for.
    warden.shieldRegen = 160; warden.shieldDelay = 0; warden.mast = true;
    wave(m, 'thorn', m.n(2), at(AMPHORA, 225, 2800, 100), { toward: amphora });
    m.music('climax');
    m.objective('warden', 'Destroy the Stormdrinker');
    onDeath(m, warden, () => m.complete('warden'));
    yield m.say('saint', 'Warden! It\'s got a mast on its back, and the cloud is going down it!');
    m.say('okonkwo', 'It feeds on the storm. Your guns will not hold those shields down. Throw it a charge: it goes dark for six seconds. Then shoot.');
    m.hint('Fly within 400 m of the Stormdrinker with a charge: its shields fall and its guns stop for six seconds.', 10);

    yield m.until(() => m.done('charge') && m.done('warden'));
    m.music('calm');
    m.complete('amphora');
    yield m.say('mule', 'Cells full. We are leaving before the sky changes its mind.');
    m.foldOut(amphora);
    yield m.say('doukas', 'Well flown, Lantern. Come home, and touch the deck before you touch anyone.');
    m.win();
  },
});
