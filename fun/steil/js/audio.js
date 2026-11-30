/* Sound, synthesised.

   No files: every voice is an oscillator or a couple of seconds of noise made
   once at startup and filtered differently for each job. Most of what is
   heard is continuous and driven straight from the bike's snapshot, so the
   ear gets the ride without an event being fired: the tyres go quiet the
   moment they leave the ground, the freewheel buzzes at the wheel's own
   speed and stops when the legs take up the chain, and above 40 km/h the
   wind is louder than all of it.

   Three layers, so each can be checked on its own:

     voiceTargets(snap, time)  what every voice should be doing, as plain
                               numbers. Pure; tests/audio-check.mjs reads it.
     createSynth(ctx)          the node graph and the one-shots, with every
                               time passed in, so it renders the same through
                               an OfflineAudioContext as it plays live.
     createAudio()             the page's side of it: the gesture that unlocks
                               the context, pause, mute.

   The riding bed is fifteen or so nodes fed by three shared noise loops;
   nothing is created per frame. Parameters are steered with setTargetAtTime
   once a frame, and only those whose target moved. */

import { AUDIO } from './config.js';
import { SURFACES } from './surfaces.js';

const TAU = Math.PI * 2;
const NOISE_SECONDS = 2;
const ONE_SHOT_FADE = 0.025;
const MUTED_KEY = 'steil.muted';
// Every noise loop is levelled to this RMS (−12 dBFS), so voice gains compare.
const NOISE_RMS = 0.25;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const SOUND = SURFACES.map((surface) => AUDIO.surfaces[surface.sound]);

/* ==========================================================================
   The mapping: snapshot → what each voice should be doing
   ========================================================================== */

/* A frequency or Q of 0 means "no opinion": the voice is silent, and its
   filter should stay where the ground it last rolled on left it, so that it
   does not sweep back up audibly on the landing.

   `streams` are track positions (m of s) where water runs under the trail. */
export function voiceTargets(snap, time, out = {}, streams = []) {
  const { wind, tyre, skid, brake, freehub, chain, planks, bed } = AUDIO;
  const speed = snap.speed;
  // Crashed, the snapshot's wheels describe a tumbling frame, not tyres on a trail.
  const riding = snap.mode !== 2;

  const gust = 1 + wind.gust * Math.sin(time * 0.71) * Math.sin(time * 0.23 + 1.7);
  const air = speed / wind.ref;
  out.wind = wind.gain * Math.min(air * air, wind.max) * gust;
  out.windHz = wind.hz[0] + wind.hz[1] * speed;
  const fast = clamp01((speed - wind.airFrom) / wind.airSpan);
  out.air = wind.air * fast * fast * gust;
  out.airHz = wind.airHz[0] + wind.airHz[1] * fast;

  /* The two tyres can be on different ground (a front wheel on the bridge,
     the rear still on dirt), so each adds its share and the filters sit at
     the level-weighted mean. */
  let roll = 0, rollHz = 0, rollQ = 0;
  let hiss = 0, hissHz = 0, hissQ = 0;
  let crunch = 0, crunchHz = 0, crunchQ = 0, grains = 0;
  let slide = 0, slideHz = 0;
  let deck = 0;
  const rolling = Math.min(speed / tyre.ref, tyre.max);
  const knobHz = speed / tyre.knobPitch;
  for (let wheel = 0; wheel < 2; wheel++) {
    const front = wheel === 0;
    const contact = riding ? (front ? snap.contactF : snap.contactR) : 0;
    if (contact <= 0) continue;
    const kind = SOUND[front ? snap.surfaceF : snap.surfaceR];
    const load = Math.min(front ? snap.loadF : snap.loadR, tyre.loadMax);
    const press = 0.5 * contact * (tyre.loadFloor + (1 - tyre.loadFloor) * load);
    const bright = 1 + tyre.loadBright * (load - 1);
    // A locked rear wheel slides at the bike's own speed.
    const slip = Math.abs(front ? snap.slipF : snap.slipR) + (front ? 0 : snap.skidR * speed);
    const sliding = clamp01((slip - skid.dead) / skid.ref);

    let g = kind.roll * press * rolling;
    roll += g;
    rollHz += g * (kind.rollHz[0] + kind.rollHz[1] * speed) * bright;
    rollQ += g * kind.rollQ;
    g = kind.hiss * press * rolling;
    hiss += g;
    hissHz += g * (kind.hissHz || knobHz) * bright;
    hissQ += g * kind.hissQ;
    g = kind.crunch * press * (rolling + skid.crunch * sliding);
    crunch += g;
    crunchHz += g * kind.crunchHz;
    crunchQ += g * kind.crunchQ;
    grains += g * kind.grains;
    g = kind.skid * 0.5 * contact * sliding;
    slide += g;
    slideHz += g * (kind.skidHz + skid.hzPerSpeed * slip);
    deck += kind.planks * press;
  }
  out.roll = roll;
  out.rollHz = roll > 0 ? rollHz / roll : 0;
  out.rollQ = roll > 0 ? rollQ / roll : 0;
  out.hiss = hiss;
  out.hissHz = hiss > 0 ? hissHz / hiss : 0;
  out.hissQ = hiss > 0 ? hissQ / hiss : 0;
  out.crunch = crunch;
  out.crunchHz = crunch > 0 ? crunchHz / crunch : 0;
  out.crunchQ = crunch > 0 ? crunchQ / crunch : 0;
  // The grain loop's playback rate: faster over the ground, more grains a second.
  out.crunchRate = crunch > 0 ? Math.max(0.4, Math.min(2.4, (grains / crunch) * speed / 7)) : 0;
  out.skid = slide;
  out.skidHz = slide > 0 ? slideHz / slide : 0;
  out.planks = planks.gain * deck * clamp01(speed / 2);
  out.planksHz = speed / planks.spacing;

  /* Pads only scrub a wheel that is turning: nothing below walking pace,
     nothing from a locked rear wheel (the skid voice has that), and nothing
     in the air, where a pull stops the wheels at once. */
  const grip = riding ? Math.max(snap.contactF, snap.contactR) : 0;
  const squeal = snap.braking * clamp01(1 - speed / brake.squealBelow);
  out.brakeHz = brake.hz[0] + brake.hz[1] * speed;
  out.brakeQ = brake.q[0] + (brake.q[1] - brake.q[0]) * squeal;
  // A narrower band passes less noise; the squeal is kept as loud as the scrub.
  out.brake = brake.gain * snap.braking * clamp01(speed / brake.fullAt) * grip
    * (1 - 0.5 * snap.skidR) * Math.sqrt(out.brakeQ / brake.q[0]);

  out.hubHz = riding ? snap.freehub * freehub.points / TAU : 0;
  /* Every click carries the same energy, so the level would climb with the
     square root of the rate. It is held from `levelHz` on: by then it is a
     buzz, and the wind is taking over anyway. */
  out.hub = freehub.gain * clamp01(out.hubHz / freehub.fadeHz)
    / Math.sqrt(Math.max(1, out.hubHz / freehub.levelHz));
  out.chainHz = snap.cadence * chain.teeth / TAU;
  out.chain = riding ? chain.gain * snap.pedalling * clamp01(snap.cadence / chain.fadeCadence) : 0;

  const breeze = 0.65 + 0.35 * Math.sin(time * 0.31 + 0.6) * Math.sin(time * 0.13);
  out.trees = bed.trees * breeze;
  out.treesHz = bed.treesHz * (0.85 + 0.3 * breeze);
  let water = 0;
  for (let i = 0; i < streams.length; i++) {
    water = Math.max(water, 1 - Math.abs(snap.s - streams[i]) / bed.streamReach);
  }
  out.stream = bed.stream * water * water * (0.75 + 0.25 * Math.sin(time * 19.3) * Math.sin(time * 7.1 + 2));
  // How much of the quiet a rider this fast still hears: gates bells and birds.
  out.calm = clamp01(1 - speed / bed.calmBelow);
  return out;
}

/* ==========================================================================
   The graph
   ========================================================================== */

// Seeded, so two renders of the same ride are the same samples.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function level(data, rms) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  const scale = rms / Math.sqrt(sum / data.length);
  for (let i = 0; i < data.length; i++) data[i] *= scale;
}

/* `ctx` is an AudioContext or an OfflineAudioContext. Every method takes the
   context time it should happen at; nothing in here reads a clock. */
export function createSynth(ctx, seed = 1) {
  const random = mulberry32(seed);
  const rate = ctx.sampleRate;
  const { bed } = AUDIO;

  const master = ctx.createGain();
  master.gain.value = AUDIO.master;
  /* A heavy landing sums a thud, a slap and the whole riding bed. The limiter
     lets that be loud without the crack of the output clipping: fast enough
     to catch the transient, and released before the next one. */
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = AUDIO.limiter.threshold;
  limiter.knee.value = AUDIO.limiter.knee;
  limiter.ratio.value = AUDIO.limiter.ratio;
  limiter.attack.value = AUDIO.limiter.attack;
  limiter.release.value = AUDIO.limiter.release;
  master.connect(limiter).connect(ctx.destination);
  const hits = ctx.createGain();
  hits.gain.value = AUDIO.shots;
  hits.connect(master);

  /* Three noises, because a rush, a hiss and a crunch are different
     material. Brown (white through a leaky integrator) is wind and tyre
     body; a resonant filter finds nothing in its top end, so the high voices
     get flat white; and gravel is neither, it is separate stones, so the
     third loop is silence with short random grains in it. Played faster,
     that loop is more stones a second and each one brighter, which is what
     riding faster over gravel does. */
  const length = Math.round(rate * NOISE_SECONDS);
  const brownBuf = ctx.createBuffer(1, length, rate);
  const whiteBuf = ctx.createBuffer(1, length, rate);
  const grainBuf = ctx.createBuffer(1, length, rate);
  const brown = brownBuf.getChannelData(0);
  const white = whiteBuf.getChannelData(0);
  const grain = grainBuf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const n = random() * 2 - 1;
    last = (last + 0.024 * n) / 1.024;
    brown[i] = last;
    white[i] = n;
  }
  /* Fine grit all the time and a stone now and then: two Poisson streams of
     short decaying bursts, [arrivals a second at the loop's natural rate,
     weight]. Dense enough to be a crunch and not a crackle. */
  const longest = Math.ceil(0.016 * rate);
  for (const [density, weight] of [[200, 0.3], [12, 0.7]]) {
    for (let at = 0; ;) {
      at += Math.ceil(-Math.log(1 - random()) / density * rate);
      if (at + longest >= length) break;
      const size = Math.round((0.004 + 0.012 * random()) * rate);
      const amount = weight * (0.5 + 0.5 * random());
      for (let j = 0; j < size; j++) grain[at + j] += amount * (random() * 2 - 1) * Math.exp(-3 * j / size);
    }
  }
  level(brown, NOISE_RMS);
  level(white, NOISE_RMS);
  // Spiky, so the same RMS would put its peaks over full scale.
  level(grain, NOISE_RMS * 0.5);

  /* A cowbell is a handful of partials that are not harmonics of one
     another, each dying at its own rate. It is rendered once into a buffer
     and played back at different speeds for the different bells of a herd,
     which costs two nodes a strike instead of ten. */
  const bellBuf = ctx.createBuffer(1, Math.round(rate * 1.2), rate);
  const bell = bellBuf.getChannelData(0);
  for (let i = 0; i < bell.length; i++) {
    const t = i / rate;
    let sample = 0;
    for (const [ratio, amount, seconds] of bed.bellPartials) {
      sample += amount * Math.sin(TAU * bed.bells[0] * ratio * t) * Math.exp(-6.9 * t / seconds);
    }
    bell[i] = sample * Math.min(1, t / 0.002);
  }
  level(bell, 0.2);

  const loop = (buffer) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start();
    return source;
  };
  const brownLoop = loop(brownBuf);
  const whiteLoop = loop(whiteBuf);
  const grainLoop = loop(grainBuf);

  // A cached automation target: a parameter is only written when it moves.
  const slot = (param) => ({ param, last: param.value });
  const gains = [];
  const voice = (input, type, hz, q) => {
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    input.connect(filter).connect(gain).connect(master);
    const made = { gain: slot(gain.gain), hz: slot(filter.frequency), q: slot(filter.Q) };
    gains.push(made.gain);
    return made;
  };
  /* A click train: the step of a sawtooth, once a period, through filters
     that turn each step into a tick. Every tick is the same whatever the
     rate, as with pawls, teeth and boards. */
  const ticker = (hz, q) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 0;
    osc.start();
    const made = voice(osc, 'bandpass', hz, q);
    made.rate = slot(osc.frequency);
    return made;
  };

  const wind = voice(brownLoop, 'lowpass', AUDIO.wind.hz[0], 0.7);
  const air = voice(whiteLoop, 'bandpass', AUDIO.wind.airHz[0], 1);
  const roll = voice(brownLoop, 'bandpass', 200, 0.7);
  const hiss = voice(whiteLoop, 'bandpass', 1500, 2);
  const crunch = voice(grainLoop, 'bandpass', 2400, 0.7);
  const crunchRate = slot(grainLoop.playbackRate);
  const skid = voice(whiteLoop, 'bandpass', 1200, AUDIO.skid.q);
  const brake = voice(whiteLoop, 'bandpass', AUDIO.brake.hz[0], AUDIO.brake.q[0]);
  const trees = voice(whiteLoop, 'bandpass', bed.treesHz, 0.5);
  const stream = voice(whiteLoop, 'bandpass', bed.streamHz, 0.9);
  const chain = ticker(AUDIO.chain.hz, AUDIO.chain.q);
  const planks = ticker(AUDIO.planks.hz, AUDIO.planks.q);

  /* The freewheel is the same click train with two resonances (the pawl, and
     the hub shell it sits in) behind a high-pass that leaves only the tick.
     Its rate is nudged by the brown noise so that it is never a pure tone. */
  const hubOsc = ctx.createOscillator();
  hubOsc.type = 'sawtooth';
  hubOsc.frequency.value = 0;
  hubOsc.start();
  const hubEdge = ctx.createBiquadFilter();
  hubEdge.type = 'highpass';
  hubEdge.frequency.value = 1100;
  hubOsc.connect(hubEdge);
  const hubGain = ctx.createGain();
  hubGain.gain.value = 0;
  for (let i = 0; i < 2; i++) {
    const ring = ctx.createBiquadFilter();
    ring.type = 'bandpass';
    ring.frequency.value = AUDIO.freehub.hz[i];
    ring.Q.value = AUDIO.freehub.q[i];
    hubEdge.connect(ring).connect(hubGain);
  }
  hubGain.connect(master);
  const hubJitter = ctx.createGain();
  hubJitter.gain.value = 0;
  brownLoop.connect(hubJitter).connect(hubOsc.frequency);
  const hub = { gain: slot(hubGain.gain), rate: slot(hubOsc.frequency), jitter: slot(hubJitter.gain) };
  gains.push(hub.gain);

  function aim(target, value, t, tau) {
    if (Math.abs(value - target.last) <= 1e-4 * (Math.abs(value) + Math.abs(target.last))) return;
    target.last = value;
    target.param.setTargetAtTime(value, t, tau);
  }
  function aimVoice(v, gain, hz, q, t, tau) {
    aim(v.gain, gain, t, tau);
    if (hz > 0) aim(v.hz, hz, t, 0.08);
    if (q > 0) aim(v.q, q, t, 0.08);
  }

  /* --- one-shots --------------------------------------------------------- */

  const shots = new Set();

  // `flat`: the gain holds at `peak` and the decay is in the source itself.
  function track(source, gain, start, duration, peak, attack, flat = false) {
    const shot = {
      source, gain, start, peak, flat,
      retiring: false,
      attackEnd: start + attack,
      end: start + duration,
      stop: start + duration + 0.05,
    };
    shots.add(shot);
    source.onended = () => {
      shots.delete(shot);
      source.disconnect();
      gain.disconnect();
      source.onended = null;
    };
  }

  function tone(t, freq, endFreq, dur, gain, type = 'sine') {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(hits);
    o.start(t);
    o.stop(t + dur + 0.05);
    track(o, g, t, dur, gain, 0.012);
  }

  function burst(t, dur, freq, gain, type = 'lowpass', sweepTo = 0, buffer = brownBuf, attack = 0, q = 0.7) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    // Somewhere different in the noise every time, so a run of landings does
    // not play the identical grain over and over.
    src.playbackRate.value = 0.85 + random() * 0.3;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(attack > 0 ? 0 : gain, t);
    if (attack > 0) g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(hits);
    src.start(t, random() * NOISE_SECONDS * 0.5);
    src.stop(t + dur + 0.05);
    track(src, g, t, dur, gain, attack);
  }

  function strike(t, hz, gain) {
    const src = ctx.createBufferSource();
    src.buffer = bellBuf;
    src.playbackRate.value = hz / bed.bells[0];
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    src.connect(g).connect(master);
    src.start(t);
    src.stop(t + bellBuf.duration);
    // Tracked like any cue, so a pause fades a ringing bell with the rest
    // instead of freezing it for the resume. The decay is in the buffer.
    track(src, g, t, bellBuf.duration, gain, 0, true);
  }

  // One note of the chime and the fanfare: a sine with a little glass on top.
  function note(t, hz, dur, gain) {
    tone(t, hz, hz, dur, gain);
    tone(t, hz * 2, hz * 2, dur * 0.5, gain * 0.2, 'triangle');
  }

  const between = (range) => range[0] + (range[1] - range[0]) * random();
  let bellAt = between(bed.bellGap) * 0.4;
  let birdAt = between(bed.birdGap) * 0.4;
  /* The ragdoll reports its bodies in a fixed order, many in one frame, so
     the first hit of a window is often a hand brushing the ground just
     before the torso lands. A window is reopened by a hit clearly harder
     than the one that opened it. */
  let impactAt = -Infinity, impactK = 0;
  let clankAt = -Infinity, clankK = 0;
  const HARDER = 1.3;

  return {
    master,

    /* Steers every continuous voice toward `m` (from voiceTargets) at time
       `t`, and rings the odd bell. Called once a frame. */
    drive(m, t) {
      aimVoice(wind, m.wind, m.windHz, 0, t, 0.12);
      aimVoice(air, m.air, m.airHz, 0, t, 0.15);
      // Tyres leave and meet the ground faster than any of the rest changes.
      aimVoice(roll, m.roll, m.rollHz, m.rollQ, t, 0.035);
      aimVoice(hiss, m.hiss, m.hissHz, m.hissQ, t, 0.035);
      aimVoice(crunch, m.crunch, m.crunchHz, m.crunchQ, t, 0.035);
      if (m.crunchRate > 0) aim(crunchRate, m.crunchRate, t, 0.1);
      aimVoice(skid, m.skid, m.skidHz, 0, t, 0.03);
      aimVoice(brake, m.brake, m.brakeHz, m.brakeQ, t, 0.04);
      aimVoice(trees, m.trees, m.treesHz, 0, t, 0.3);
      aim(stream.gain, m.stream, t, 0.08);
      aim(chain.gain, m.chain, t, 0.04);
      aim(chain.rate, m.chainHz, t, 0.03);
      aim(planks.gain, m.planks, t, 0.03);
      aim(planks.rate, m.planksHz, t, 0.03);
      aim(hub.gain, m.hub, t, 0.03);
      aim(hub.rate, m.hubHz, t, 0.03);
      aim(hub.jitter, m.hubHz * AUDIO.freehub.jitter / NOISE_RMS, t, 0.03);

      if (t >= bellAt) {
        bellAt = t + between(bed.bellGap);
        if (m.calm > 0) {
          // A cow lifting its head: one bell, struck two or three uneven times.
          const hz = bed.bells[Math.floor(random() * bed.bells.length)] * (0.97 + 0.06 * random());
          const far = bed.bell * m.calm * (0.35 + 0.65 * random());
          let at = t + 0.02;
          for (let n = 1 + Math.floor(random() * 3); n > 0; n--) {
            strike(at, hz, far * (0.6 + 0.4 * random()));
            at += 0.22 + 0.4 * random();
          }
        }
      }
      if (t >= birdAt) {
        birdAt = t + between(bed.birdGap);
        if (m.calm > 0) {
          const hz = 3100 + 1700 * random();
          for (let n = 2 + Math.floor(random() * 3), at = t + 0.02; n > 0; n--, at += 0.1 + 0.05 * random()) {
            tone(at, hz, hz * (1.12 + 0.2 * random()), 0.07, bed.bird * m.calm);
          }
        }
      }
    },

    /* Every continuous voice to nothing: the pause, and a hidden tab. Gone
       within a tenth of a second (−58 dB at 100 ms), and still a curve,
       not a step, so there is no click. */
    silence(t) {
      for (const gain of gains) aim(gain, 0, t, 0.015);
    },

    /* Fades out whatever one-shots are sounding, over 25 ms. `running` is
       whether the context clock is moving: an interrupted context is already
       silent, and a fade scheduled on its frozen clock would keep a fragment
       of the cue to play on the next resume. */
    retire(t, running) {
      for (const shot of shots) {
        // A quick resume must not restore this envelope, and another pause
        // must not extend its fade.
        if (shot.retiring && running) continue;
        shot.retiring = true;
        const gain = shot.gain.gain;
        if (!running || t <= shot.start || t >= shot.stop) {
          gain.cancelScheduledValues(t);
          gain.setValueAtTime(0, t);
          shot.source.stop(t);
          continue;
        }
        if (typeof gain.cancelAndHoldAtTime === 'function') {
          gain.cancelAndHoldAtTime(t);
        } else {
          // Firefox can cancel automation but cannot hold its current value.
          // Both envelopes above are simple enough to work that value out.
          const held = shot.flat ? shot.peak : t < shot.attackEnd
            ? shot.peak * (t - shot.start) / (shot.attackEnd - shot.start)
            : t < shot.end
              ? shot.peak * Math.pow(0.0001 / shot.peak, (t - shot.attackEnd) / (shot.end - shot.attackEnd))
              : 0.0001;
          gain.cancelScheduledValues(t);
          gain.setValueAtTime(held, t);
        }
        const stop = Math.min(t + ONE_SHOT_FADE, shot.stop);
        gain.linearRampToValueAtTime(0, stop);
        shot.source.stop(stop);
      }
    },

    // The wheels leaving a lip: the tyre noise is cut off, and air takes its place.
    launch(t) {
      burst(t, 0.3, 480, 0.09, 'bandpass', 1900, whiteBuf, 0.07, 0.9);
    },

    // A bunny-hop is the tyres snapping off the ground, not a spring.
    hop(t) {
      tone(t, 150, 72, 0.09, 0.09);
      burst(t, 0.06, 2600, 0.045, 'highpass', 0, whiteBuf);
    },

    /* A rigid bike lands all at once. The frame's thud and the slap of the
       tyre carcass are always there and grow with the speed into the ground;
       a heavy landing adds the chain hitting the stay, and a bottom-out the
       rim finding the ground through the tyre. */
    land(t, vn, quality) {
      const k = clamp01(vn / AUDIO.landRef);
      tone(t, 96 + 50 * k, 44, 0.12 + 0.14 * k, 0.07 + 0.2 * k);
      burst(t, 0.07 + 0.07 * k, 900 + 500 * k, 0.1 + 0.3 * k, 'bandpass', 260, whiteBuf, 0, 1.2);
      if (quality === 'clean') return;
      tone(t + 0.012, 640, 380, 0.05, 0.05, 'triangle');
      burst(t + 0.01, 0.05, 3400, 0.045, 'highpass', 0, whiteBuf);
      if (quality !== 'bottom') return;
      tone(t + 0.004, 1180, 1120, 0.16, 0.045, 'triangle');
      tone(t, 62, 34, 0.26, 0.15);
    },

    /* The bike going down: metal and plastic on the ground, a few uneven
       clacks dying away. The rider's own hits arrive through `impact`. */
    crash(t) {
      burst(t, 0.42, 1500, 0.12, 'bandpass', 480, whiteBuf, 0.008, 0.8);
      let at = t;
      for (let i = 0; i < 4; i++) {
        const weight = 1 - i * 0.2;
        const hz = 620 + 900 * random();
        tone(at, hz, hz * 0.7, 0.05 + 0.03 * random(), 0.07 * weight, 'triangle');
        burst(at, 0.035, 3000, 0.05 * weight, 'highpass', 0, whiteBuf);
        at += 0.07 + 0.16 * random();
      }
    },

    /* One body of the ragdoll meeting the ground at `speed` m/s. Harder is
       louder, longer and a little higher; the ground decides the note and how
       much crack there is on top of it. `surface` is a SURFACES id, or −1 for
       a tree, a rock or a wall. The bike is metal, so its hits ring instead. */
    impact(t, speed, surface, body) {
      const k = clamp01(speed / AUDIO.impactRef);
      if (body === 'bike') {
        if (k < 0.08 || (t - clankAt < AUDIO.impactGap && k <= clankK * HARDER)) return;
        clankAt = t;
        clankK = k;
        const hz = 700 + 600 * random();
        tone(t, hz, hz * 0.8, 0.06 + 0.08 * k, 0.03 + 0.08 * k, 'triangle');
        tone(t, hz * 2.37, hz * 2.1, 0.04 + 0.05 * k, 0.015 + 0.04 * k, 'triangle');
        burst(t, 0.03 + 0.03 * k, 3200, 0.02 + 0.06 * k, 'highpass', 0, whiteBuf);
        return;
      }
      // A ragdoll settling touches down dozens of times; those are not hits.
      if (k < 0.08 || (t - impactAt < AUDIO.impactGap && k <= impactK * HARDER)) return;
      impactAt = t;
      impactK = k;
      const kind = SOUND[surface] ?? AUDIO.solid;
      const hz = kind.thud * (0.8 + 0.5 * k);
      tone(t, hz, hz * 0.4, 0.1 + 0.12 * k, 0.05 + 0.2 * k);
      burst(t, 0.08 + 0.1 * k, 500 + 900 * k, 0.04 + 0.13 * k, 'lowpass', 150);
      burst(t, 0.04 + 0.04 * k, 2800, kind.crack * (0.02 + 0.07 * k), 'highpass', 0, whiteBuf);
    },

    /* Two notes: up a fourth when ahead of the best (or when there is no best
       to be behind), down a minor third when behind. The second is the same
       interval a doorbell falls by, so it informs without scolding. */
    checkpoint(t, delta) {
      note(t, 783.99, 0.34, 0.12);
      note(t + 0.13, delta > 0 ? 659.25 : 1046.5, 0.5, 0.12);
    },

    /* Across the line: a broken C major chord, one note longer for each step
       of the podium, and for gold the octave held on top. Without a medal it
       is the two notes of a job done. */
    finish(t, medal) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      const count = medal === 'gold' ? 4 : medal === 'silver' ? 3 : medal === 'bronze' ? 2 : 0;
      if (count === 0) {
        note(t, 392, 0.3, 0.12);
        note(t + 0.16, 523.25, 0.7, 0.12);
        return;
      }
      for (let i = 0; i < count; i++) note(t + i * 0.11, notes[i], i === count - 1 ? 0.9 : 0.3, 0.12);
      if (medal !== 'gold') return;
      note(t + 0.44, 1318.5, 1.1, 0.09);
      note(t + 0.44, 1567.98, 1.1, 0.07);
    },
  };
}

/* ==========================================================================
   The page's side
   ========================================================================== */

export function createAudio() {
  let ctx = null;
  let synth = null;
  let muted = false;
  let started = false;
  let streams = [];
  const targets = {};
  /* `parked` is our own record of having put the context to sleep, kept
     apart from `ctx.state` because suspend and resume are both asynchronous:
     the state lags the intent, and the intent is what every guard below
     wants to know. */
  let parked = false;
  let parkTimer = 0;
  let parkReady = false;
  let suspendPending = false;
  // Quieted by this file for a hidden tab, and so to be woken by it.
  let hiddenQuiet = false;

  try {
    muted = localStorage.getItem(MUTED_KEY) === '1';
  } catch { /* storage can be blocked; the session then starts unmuted */ }

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    /* The constructor can throw (Safari at its limit of hardware contexts).
       The game then runs silent instead of failing the gesture that starts it. */
    try {
      ctx = new AC();
    } catch {
      return false;
    }
    synth = createSynth(ctx, (Math.random() * 0xffffffff) >>> 0);
    if (muted) synth.master.gain.value = 0;
    return true;
  }

  /* The safety net under every resume a browser is allowed to refuse. Most
     calls to `start` come from a click or a key, which is when a browser
     permits `resume`. A gamepad press is polled off the animation frame and
     carries no user activation, so its resume may be refused and the run
     would open silent. The next real gesture anywhere then retries.

     Armed until a resume SUCCEEDS, not until a gesture arrives: Chrome on
     touch grants activation on the synthesised click and not on pointerdown,
     and a retry that disarmed on the first event would spend its only try on
     the one that does not count. */
  let gestureRetryArmed = false;
  const RETRY_GESTURES = ['pointerdown', 'touchstart', 'keydown', 'click'];

  function disarmGestureResume() {
    if (!gestureRetryArmed) return;
    gestureRetryArmed = false;
    for (const type of RETRY_GESTURES) window.removeEventListener(type, retryGestureResume, true);
  }

  function suspendParked() {
    if (!ctx || !parked || !parkReady || suspendPending
      || ctx.state === 'suspended' || ctx.state === 'closed') return;
    suspendPending = true;
    ctx.suspend().then(() => {
      suspendPending = false;
      // A start can arrive while the suspension is in flight and still see a
      // running context. Its newer intent is honoured once the suspension lands.
      if (!parked) start();
    }, () => { suspendPending = false; });
  }

  function resumeContext() {
    // Asked for inside the gesture itself; deferring it can lose the browser's
    // permission. The answer may arrive after a later pause.
    ctx.resume().then(() => {
      if (parked) suspendParked();
      else if (ctx.state === 'running') disarmGestureResume();
    }, () => { /* a later genuine gesture can still unlock the context */ });
  }

  function retryGestureResume() {
    if (!ctx || !started || parked || ctx.state === 'running') {
      disarmGestureResume();
      return;
    }
    resumeContext();
  }

  function armGestureResume() {
    if (gestureRetryArmed || !ctx || !started || parked || ctx.state === 'running') return;
    gestureRetryArmed = true;
    for (const type of RETRY_GESTURES) window.addEventListener(type, retryGestureResume, true);
  }

  /* Runs on every resume, not only the first: browsers suspend a context
     when the tab goes to the background or the device takes the audio away. */
  function start() {
    if (!ctx && !build()) return;
    started = true;
    hiddenQuiet = false;
    parked = false;
    parkReady = false;
    clearTimeout(parkTimer);
    /* Anything but running, not just 'suspended': iOS reports 'interrupted'
       after a phone call. If the resume is refused, the context has not come
       up by the next frame and the retry waits for a real gesture. */
    if (ctx.state !== 'running') {
      // The browser can freeze a pause's fade before its scheduled stop.
      synth.retire(ctx.currentTime, false);
      resumeContext();
      requestAnimationFrame(() => {
        if (ctx && started && !parked && ctx.state !== 'running') armGestureResume();
      });
    }
  }

  function park() {
    const t = ctx.currentTime;
    synth.silence(t);
    // A chime or a crash tail finishes before the context parks, and does
    // not freeze mid-note to return when the menu closes.
    synth.retire(t, ctx.state === 'running');
    /* Then the whole machine stops: a paused game should not keep the audio
       thread working to produce silence. The suspend waits out the fade
       first, because suspending mid-ramp freezes the ramp and the pause
       arrives as a click. */
    parked = true;
    parkReady = false;
    disarmGestureResume();
    clearTimeout(parkTimer);
    parkTimer = setTimeout(() => {
      if (!parked) return;
      parkReady = true;
      suspendParked();
    }, AUDIO.parkAfter * 1000);
  }

  /* A hidden tab stops the animation frames that steer the voices, and every
     voice would hold its last level for as long as the tab stays hidden.
     Main pauses a run itself; the title and result screens are this file's
     to quiet, and to wake on return. `hiddenQuiet` survives only if nothing
     else asked for quiet meanwhile, so a run main paused stays silent. */
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (!started || parked || !ctx) return;
        park();
        hiddenQuiet = true;
      } else if (hiddenQuiet) {
        start();
      }
    });
  }

  /* A sound scheduled against a clock that is not moving would sit in the
     queue and play, stale, on the next resume. So nothing is scheduled then. */
  const live = () => started && !parked && ctx?.state === 'running';

  return {
    start,
    get muted() { return muted; },
    // Presentation only: the gesture retry above owns the recovery.
    get needsGesture() {
      return started && !parked && !muted && gestureRetryArmed && ctx?.state === 'suspended';
    },
    // For the debug hatch.
    get context() { return ctx; },

    // Where water crosses the trail: track s of each bridge, from main.
    setStreams(list) {
      streams = list;
    },

    /* Not gated on `muted`: the master is already at zero, and the voices
       have to keep following the ride, or unmuting at a standstill would
       replay a moment of the wind from when the sound went off. */
    ambience(snap) {
      if (live()) synth.drive(voiceTargets(snap, ctx.currentTime, targets, streams), ctx.currentTime);
    },
    launch() {
      if (live()) synth.launch(ctx.currentTime);
    },
    hop() {
      if (live()) synth.hop(ctx.currentTime);
    },
    land(vn, quality) {
      if (live()) synth.land(ctx.currentTime, vn, quality);
    },
    crash() {
      if (live()) synth.crash(ctx.currentTime);
    },
    // Main forwards each ragdoll 'impact' event: audio.impact(e.speed, e.surface, e.body).
    impact(speed, surface, body) {
      if (live()) synth.impact(ctx.currentTime, speed, surface, body);
    },
    checkpoint(delta) {
      if (live()) synth.checkpoint(ctx.currentTime, delta);
    },
    finish(medal) {
      if (live()) synth.finish(ctx.currentTime, medal);
    },

    toggleMute() {
      muted = !muted;
      // Ramped: a step in gain under running voices is a click on every press of M.
      if (synth) synth.master.gain.setTargetAtTime(muted ? 0 : AUDIO.master, ctx.currentTime, 0.02);
      try {
        localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
      } catch { /* the choice still holds for this session */ }
      return muted;
    },

    quiet() {
      hiddenQuiet = false;
      if (started && ctx) park();
    },
  };
}
