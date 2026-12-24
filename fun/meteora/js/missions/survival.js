/* Meteora — Survival: endless waves, flown as a run.

   Waves fold in from somewhere the player is not looking, two and one more
   each wave up to ten. From the third they are mixed: a pack of Mites every
   third wave, Talons from the fifth, an ace at the head of every fifth, a
   Warden corvette with its escort every tenth. From the sixth some of the
   Harrow are elites (elites.js), and from there on all of them get
   tougher and hit harder by the wave.

   Elites, aces and Wardens leave salvage (salvage.js), and so does the odd
   other wreck: fly through it. Most waves come with a contract
   (contracts.js) that pays for winning them a certain way. When a wave is down the pilot picks one of three upgrades (upgrades.js)
   and flies on with it: the run is the ship they end up with. A kill scores
   its class's worth times the wave; secondaries rearm one round every eight
   seconds; the best score is kept per hull. */

import { FIELD, COMBAT } from '../config.js';
import { defineMission } from '../mission.js';
import { spawnPoints, waveSize } from '../combat.js';
import { refit, setDefaultMission } from '../world.js';
import { drawUpgrades, takeUpgrade } from '../upgrades.js';
import { FLARES, charge } from '../pilot-systems.js';
import { ELITES, makeElite } from '../elites.js';
import { dropSalvage } from '../salvage.js';
import { createStorm } from '../storm.js';
import { onDeath } from './kit.js';
import { CONTRACTS, offerContract, payContract } from '../contracts.js';
import { forward } from '../flight.js';
import { normalize, sub } from '../vec.js';

const ELITE_KEYS = Object.keys(ELITES);
/* The corvette of every tenth wave, and what makes it more than one: the
   first may be a plain Warden; after that it never is. */
const BOSSES = {
  warden: { name: 'Warden', text: 'a Warden' },
  brood: { name: 'Broodwarden', text: 'a Broodwarden, and it hatches Mites', every: 24, broods: 4 },
  storm: { name: 'Stormwarden', text: 'a Stormwarden, and the storm that follows it' },
};
const VOLATILE = { damage: 60, blast: 90, push: 4e5, shieldMul: 1, hullMul: 1, rockMul: 1, pierce: 0.2, friendlyBlast: true };

export const SURVIVAL = defineMission({
  id: 'survival', title: 'Survival', location: 'Belt sector 7', field: FIELD, fieldSeed: 1234, seed: 1234,
  bestKey: 'meteora.best', rearm: 8, hints: false, music: 'combat',
  models: ['interceptor', 'talon', 'mite', 'warden', 'fighter', 'shuttle'],
  // A kill scores its class's worth times the wave, half as much again for an elite.
  scoreKill: (e, world) => Math.round((e.def.score ?? 100) * Math.max(1, world.wave) * (e.elite ? 1.5 : 1) * (world.missionDef.condition?.score ?? 1)),
  *script(m) {
    const w = m.world, p = w.player;
    // The daily run's condition (daily.js) bends some of the rules.
    const { elitesFrom = 6, swarmEvery = 3, aceEvery = 5, salvage = 0.16, oil = 0, elite: only = null, fit = null } = w.missionDef.condition ?? {};
    if (fit) { p.base = fit(p.base); refit(w); p.shield = Math.min(p.shield, p.maxShield); }
    const hostilesLeft = () => w.entities.some(e => e.team === 1 && e.alive);
    m.on('shipKilled', ev => {
      const e = w.byId.get(ev.id);
      if (!e || e.team !== 1) return;
      if (oil && e.lastHitBy === p.id) charge(w, 8 * oil);
      if (e.elite || e.big || e.cls === 'ninth' || (e.cls !== 'mite' && w.rng.next() < salvage)) dropSalvage(w, ev.pos, ev.vel);
      if (!e.volatile) return;
      w.events.push({ type: 'missileExplode', pos: [...ev.pos], targetId: null, team: 1, vel: [...ev.vel], weapon: 'volatile', torpedo: true });
      w.blast(VOLATILE, ev.pos, e.id);
    });
    m.on('shipHit', ev => {
      if (ev.id !== p.id || !p.mods.secondWind || p.windSpent === w.wave || !p.alive || p.hull >= p.maxHull * 0.25) return;
      p.windSpent = w.wave;
      p.quad.fill(p.maxShield / 4); p.shield = p.maxShield;
      w.events.push({ type: 'secondWind' });
    });
    let lastContract = null, boss = null;
    for (;;) {
      w.wave++;
      const n = waveSize(w.wave), tenth = w.wave % 10 === 0;
      let points = spawnPoints(w.rng, p.ship.pos, forward([0, 0, 0], p.ship), n);
      // Nobody folds in on the way down a black hole.
      for (let i = 0; w.well && i < 20 && points.some(q => w.well.distance(q) < w.well.rs * 4); i++) points = spawnPoints(w.rng, p.ship.pos, forward([0, 0, 0], p.ship), n);
      const toward = pos => normalize([0, 0, 0], sub([0, 0, 0], p.ship.pos, pos));
      // Compounding, because the player's upgrades compound too: a run has to end.
      const tough = 1.1 ** Math.max(0, w.wave - 6), sharp = 1.12 ** Math.max(0, w.wave - 5);
      let elites = 0;
      const enter = (cls, pos, o = {}) => {
        const elite = !o.name && cls !== 'mite' && cls !== 'warden' && w.wave >= elitesFrom && w.rng.next() < Math.min(0.5, 0.06 * (w.wave - elitesFrom + 2)) ? only ?? w.rng.pick(ELITE_KEYS) : null;
        const e = m.spawn(cls, {
          team: 1, pos, forward: toward(pos), throttle: 0.8, tags: ['wave'], hullScale: tough,
          ...o,
        });
        if (e.gun && sharp > 1) e.gun.params = { ...e.gun.params, damage: e.gun.params.damage * sharp };
        if (elite) { makeElite(e, elite, w.rng); elites++; }
        return e;
      };
      // A Warden wave brings the corvette and half the fighters.
      const fighters = tenth ? points.slice(0, Math.ceil(n / 2)) : points;
      for (const pos of fighters) enter(w.wave >= 5 && w.rng.next() < 0.22 ? 'talon' : 'thorn', pos);
      const swarm = w.wave >= Math.min(3, swarmEvery) && w.wave % swarmEvery === 0;
      if (swarm) {
        for (let k = 0; k < 6; k++) enter('mite', points[0].map((c, i) => c + w.rng.range(-80, 80) + (i === 1 ? 40 : 0)), { throttle: 1 });
      }
      // Every fifth wave is led by an ace: a bone-white Thorn that out-turns
      // the rest, takes four times the killing and is worth fifteen of them.
      const ace = w.wave % aceEvery === 0 && !tenth;
      if (ace) enter('ninth', points[points.length - 1].map((c, i) => c + (i === 1 ? 120 : 0)), { name: 'Harrow ace' });
      if (tenth) {
        const at = p.ship.pos.map((c, i) => c + (points[0][i] - c) * 0.8);
        // A sector with a storm of its own needs no second one.
        boss = BOSSES[w.wave === 10 && w.rng.next() < 0.34 ? 'warden' : w.storm || w.rng.next() < 0.5 ? 'brood' : 'storm'];
        const e = enter('warden', at, { fold: true, hullScale: 0.35 + 0.02 * w.wave, shieldScale: 0.5, helm: { path: [at, [...p.ship.pos]], speed: 55, then: 'hold' }, name: boss.name });
        if (boss === BOSSES.brood) m.thread((function* () {
          for (let left = BOSSES.brood.broods; left > 0; left--) {
            yield m.wait(BOSSES.brood.every);
            if (!e.alive) return;
            for (let k = 0; k < 3; k++) enter('mite', e.ship.pos.map((c, i) => c + (i === 1 ? -110 : (k - 1) * 40)), { throttle: 1 });
            w.events.push({ type: 'hatch', pos: [...e.ship.pos] });
          }
        })(), 'brood');
        if (boss === BOSSES.storm) {
          w.storm = createStorm(); e.mast = true;
          onDeath(m, e, () => { w.storm = null; });
        }
      }
      const kinds = [tenth && boss.text, ace && 'an ace', swarm && 'a Mite swarm', elites && `${elites} elite${elites > 1 ? 's' : ''}`].filter(Boolean);
      const kind = kinds.length ? (kinds.length === 1 && ace ? 'led by an ace' : kinds.length === 1 && swarm ? 'Mite swarm' : kinds.join(', ')) : null;
      w.events.push({ type: 'wave', n: w.wave, count: w.entities.filter(e => e.team === 1 && e.alive).length, kind, pos: points[0], lead: tenth ? 'boss' : ace ? 'ace' : null });
      const contract = offerContract(m, w.wave, lastContract);
      if (contract) { lastContract = contract.key; m.objective(contract.id, contract.text, { bonus: true }); if (contract.until) m.timer(contract.id, 'Contract', contract.until - w.time); }
      let open = !!contract;
      yield m.until(() => {
        const cleared = !hostilesLeft();
        const verdict = open ? CONTRACTS[contract.key].check(m, contract, cleared) : null;
        if (verdict) { open = false; m.removeTimer(contract.id); CONTRACTS[contract.key].close?.(m, contract); }
        if (verdict === 'done') { m.complete(contract.id); payContract(m, contract); } else if (verdict === 'failed') { m.fail(contract.id); if (contract.mark) contract.mark.marked = false; }
        return cleared;
      });
      // Down: mend, restock the flares, and choose.
      if (p.mods.mend) p.hull = Math.min(p.maxHull, p.hull + p.maxHull * p.mods.mend);
      p.flares.count = Math.min(p.flares.max, p.flares.count + Math.ceil(FLARES.capacity / 3));
      yield m.wait(1.6);
      w.draft = { options: drawUpgrades(w), wave: w.wave };
      if (w.draft.options.length) w.events.push({ type: 'draft', options: w.draft.options, wave: w.wave });
      yield m.wait(COMBAT.wave.delay - 1.6);
      // The game holds the fight until the pilot has chosen (main.js); with
      // nobody at the screen the first card is taken.
      if (w.draft?.options.length) takeUpgrade(w, w.draft.options[0]);
      w.draft = null;
      if (contract) m.dropObjective(contract.id);
    }
  },
});

setDefaultMission(SURVIVAL);
