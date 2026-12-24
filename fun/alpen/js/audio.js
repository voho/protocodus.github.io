/* Sound, synthesised.

   No files. Everything here is an oscillator or a couple of seconds of noise
   generated once at startup and filtered differently for each job, which
   keeps the whole game to the three hundred kilobytes of three.js and costs
   nothing to load. There are no audio assets in this project and there is not
   going to be one.

   Most of what you hear is continuous and driven straight from the physics,
   which is the point: the wind is the rider's speed, the hiss is how hard the
   edge is working, and the snow under the board stops dead the moment the
   board leaves it. That silence is the single most effective thing in here —
   a jump is quiet, and the landing is loud, and the ear gets the whole story
   without a single sample being triggered by an event.

   There are six continuous voices now rather than two, and the split is the
   whole of what changed.

   The air is two of them. A rush, which is the body of it, and a whistle
   above it that only exists past about half speed — because a wind voice that
   simply gets louder is a fan getting closer, and what a run actually does is
   climb. The rush is also the only voice that survives a jump: you are still
   moving through air at forty metres a second, and cutting it entirely made
   every landing sound like a tab being switched back to.

   The snow is the other three, and they all go to nothing in the air. A
   rumble, which is the board over the ground and rises with speed. An edge,
   which is the carve — a tight, high hiss whose level comes off `carveLoad`,
   the same number the physics uses for how hard the edge is being asked to
   hold. And a wash, which is the slide, broad and low and completely
   separate. Those last two used to be one voice fed only by the slide, so a
   railed carve at a hundred kilometres an hour — the most committed thing you
   can do on a snowboard — was silent, and the only way to make a noise was to
   lose the edge. Now the carve sings and the slide roars, and they are
   different sounds because they are different things happening to the snow.
   The sixth is the scrape of a fallen body: silent in the air and driven by
   actual contact speed once the tumble reaches the hill.

   Everything is behind a user gesture, because browsers require it and
   because a page that starts making noise on its own deserves what it gets. */

import { RIDER } from './config.js';

const NOISE_SECONDS = 2;
const ONE_SHOT_FADE = 0.025;
/* Events over the wind. Measured through the whole graph, the continuous
   voices at a hundred kilometres an hour sat ten decibels above a hard
   landing, so the loudest thing that can happen to a rider was masked by
   the air. */
const EVENT_LEVEL = 2.6;
const LEVEL = 0.75;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function createAudio() {
  let ctx = null;
  let master = null;
  let brownBuf = null;
  let whiteBuf = null;
  let rush = null;
  let whistle = null;
  let rumble = null;
  let edge = null;
  let wash = null;
  let scrape = null;
  let grind = null;
  let grindHum = null;
  let roar = null;
  let snowPan = null;
  let valley = null;
  let voices = [];
  let room = null;
  let motor = null;
  let indoors = false;
  const oneShots = new Set();
  let muted = false;
  let started = false;
  let lastBodyImpact = -Infinity;
  let thunderUntil = -Infinity;
  /* `parked` is our own record of having deliberately put the context to
     sleep, kept separately from `ctx.state` because suspend and resume are
     both asynchronous — the state lags the intent by however long the
     browser takes, and the intent is the thing every guard below actually
     wants to know. */
  let parked = false;
  let parkTimer = 0;
  let parkReady = false;
  let suspendPending = false;
  let ambienceAt = 0;
  let snowContact = null;
  let bodyContact = null;
  let railContact = null;

  try {
    muted = localStorage.getItem('alpen.muted') === '1';
  } catch { /* private mode; the default stands */ }

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : LEVEL;
    /* A hard landing sums the land mix, the stomp and six ambient voices —
       comfortably past unity into the destination, which clips digitally on
       every big hit. A gentle limiter on the way out lets the loud moments
       stay loud without the crack: high ratio, soft knee, fast enough attack
       that the transient is caught rather than let through. */
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 24;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    master.connect(limiter).connect(ctx.destination);

    /* Two noises, because a rush and a hiss are not the same material.

       Brown-ish noise — white through a leaky integrator — is what wind and
       a board over snow are made of; white through a speaker is a fault
       report. But a hiss is the opposite problem: the edge cutting and the
       spray leaving it are almost all top end, and a resonant filter has
       nothing to find up there in a signal that falls off at six decibels an
       octave. So the high voices get their own flat noise and the low ones
       keep the brown. */
    const len = ctx.sampleRate * NOISE_SECONDS;
    brownBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    whiteBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const b = brownBuf.getChannelData(0);
    const w = whiteBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const n = Math.random() * 2 - 1;
      last = (last + 0.024 * n) / 1.024;
      b[i] = last * 3.2;
      w[i] = n * 0.7;
    }

    // Only the cutting edge and displaced snow follow the rider's lean.
    // Keep the wind, body rumble and impacts in the middle; the modest width
    // communicates which edge is loaded without pulling the whole mix away.
    // One shared panner, created once, and the original mono graph on older
    // Web Audio implementations.
    if (ctx.createStereoPanner) {
      try {
        snowPan = ctx.createStereoPanner();
        snowPan.connect(master);
      } catch { snowPan = null; }
    }

    /* THE FAR SIDE OF THE VALLEY. Every one-shot was bone dry, in a place a
       kilometre wide with rock on both sides. A mountain does not answer
       with a hall's smooth tail but with the sound again, late and dull,
       off one face and then the other: two crossed delays do that for next
       to nothing, where a convolver would cost a phone real work. The
       continuous voices stay out of it, being the rider's own. */
    if (ctx.createDelay && ctx.createStereoPanner) {
      const send = ctx.createGain();
      send.gain.value = 0.34;
      const out = ctx.createGain();
      out.gain.value = 1;
      const faces = [[0.41, -0.75], [0.67, 0.75]].map(([late, side]) => {
        const delay = ctx.createDelay(1);
        delay.delayTime.value = late;
        const dull = ctx.createBiquadFilter();
        dull.type = 'lowpass';
        dull.frequency.value = 1300;
        dull.Q.value = 0.3;
        const pan = ctx.createStereoPanner();
        pan.pan.value = side;
        send.connect(delay).connect(dull).connect(pan).connect(out);
        return { delay, dull };
      });
      faces.forEach(({ dull }, i) => {
        const back = ctx.createGain();
        back.gain.value = 0.3;
        dull.connect(back).connect(faces[1 - i].delay);
      });
      out.connect(master);
      valley = { send, out };
    }

    const loop = (buffer, type, freq, q, output = master) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(filter).connect(g).connect(output);
      src.start();
      return { src, filter, gain: g };
    };

    rush = loop(brownBuf, 'lowpass', 700, 0.7);
    whistle = loop(whiteBuf, 'bandpass', 1100, 2.6);
    rumble = loop(brownBuf, 'lowpass', 160, 1.1);
    edge = loop(whiteBuf, 'bandpass', 2600, 3.4, snowPan || master);
    wash = loop(brownBuf, 'bandpass', 900, 0.8, snowPan || master);
    // A fallen rider is clothing, board and body dragging through snow, not
    // an edged snowboard. Keeping that scrape on its own voice lets it begin
    // only when the tumble has reached the ground and stop again on a bounce.
    scrape = loop(whiteBuf, 'bandpass', 1050, 0.95);
    // A board on a rail: a narrow, high rasp for the steel or the grain, over
    // a low resonance for the thing itself. Both silent anywhere else.
    grind = loop(whiteBuf, 'bandpass', 3200, 5.5);
    grindHum = loop(brownBuf, 'bandpass', 320, 7);
    // The avalanche: all weight, and no edge to it until it is close.
    roar = loop(brownBuf, 'lowpass', 90, 0.9);
    /* A tube of ice answers at once, and rings: the board's own sounds through
       a short loop, let in only while the rider is inside one. */
    if (ctx.createDelay) {
      room = ctx.createGain();
      room.gain.value = 0;
      const slap = ctx.createDelay(0.2);
      slap.delayTime.value = 0.061;
      const hard = ctx.createBiquadFilter();
      hard.type = 'lowpass';
      hard.frequency.value = 2600;
      const again = ctx.createGain();
      again.gain.value = 0.62;
      for (const voice of [edge, wash, rumble, scrape]) voice.gain.connect(room);
      room.connect(slap).connect(hard).connect(master);
      hard.connect(again).connect(slap);
    }
    // A big diesel in low gear, heard before it is seen
    motor = loop(brownBuf, 'bandpass', 62, 4.5);
    voices = [motor, rush, whistle, rumble, edge, wash, scrape, grind, grindHum, roar];
    return true;
  }

  /* The safety net under every resume that a browser is allowed to refuse.

     Most calls to `start` arrive from a user gesture — the curtain's click
     or a keydown in `begin` — which is precisely the condition under which
     a browser permits `resume`. But not all of them: a gamepad press is
     polled off the animation frame and carries no user activation, so its
     `resume()` is allowed to reject, and the run would open silent with
     the HUD still saying sound was on. When that happens, the next real
     gesture — a key, a tap, a click, anywhere — retries the resume.

     Armed until a resume actually SUCCEEDS, not until a gesture merely
     arrives. Not every event here carries activation on every browser —
     Chrome on touch grants it on the synthesized click rather than on
     pointerdown (the same quirk the curtain's click handler documents) —
     and a one-shot that disarmed on the first event burned its only try
     on the one that doesn't qualify, leaving every later gesture unable
     to unlock the audio it was armed for. */
  let gestureRetryArmed = false;
  const RETRY_GESTURES = ['pointerdown', 'touchstart', 'keydown', 'click'];

  function disarmGestureResume() {
    if (!gestureRetryArmed) return;
    gestureRetryArmed = false;
    for (const type of RETRY_GESTURES) {
      window.removeEventListener(type, retryGestureResume, true);
    }
  }

  function suspendParked() {
    if (!ctx || !parked || !parkReady || suspendPending
      || ctx.state === 'suspended' || ctx.state === 'closed') return;
    suspendPending = true;
    ctx.suspend().then(() => {
      suspendPending = false;
      // A start can arrive while suspension is in flight and still see a
      // running context. Honor its newer intent once the suspension lands.
      if (!parked) start();
    }, () => { suspendPending = false; });
  }

  function resumeContext() {
    // Keep the request inside the genuine gesture; deferring it can lose
    // browser activation. Its result may arrive after a subsequent pause.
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
    for (const type of RETRY_GESTURES) {
      window.addEventListener(type, retryGestureResume, true);
    }
  }

  /* Called on every resume, not just the first. Browsers suspend an
     AudioContext when the tab goes to the background or the device takes
     the audio away, and returning early on `started` left the graph running
     into a suspended context — permanently silent, with the HUD still
     saying the sound was on. */
  function start() {
    if (!ctx && !build()) return;
    started = true;
    parked = false;
    parkReady = false;
    clearTimeout(parkTimer);
    ambienceAt = -Infinity;
    snowContact = null;
    bodyContact = null;
    // Whatever echo the pause froze in the delays runs out before they are
    // heard again.
    valley?.out.gain.setTargetAtTime(1, ctx.currentTime + 1.6, 0.2);
    /* Tested against anything-but-running rather than 'suspended': iOS
       reports the non-standard 'interrupted' after a phone call or Siri,
       and matching only 'suspended' left those sessions permanently silent
       with the HUD still saying sound was on. The catch covers a context
       that has been closed under us, where resume() rejects. The resume can
       also be *refused* — a start reached from the gamepad poll has no user
       activation behind it — so if the context has not come up by the next
       frame, the retry below waits on the next genuine gesture. */
    if (ctx.state !== 'running') {
      // The browser can freeze a pause fade before its scheduled stop.
      // Retire that silent remainder before the clock starts moving again.
      retireShots(ctx.currentTime);
      resumeContext();
      requestAnimationFrame(() => {
        if (ctx && started && !parked && ctx.state !== 'running') armGestureResume();
      });
    }
  }

  const now = () => (ctx ? ctx.currentTime : 0);

  /* --- the six continuous voices --------------------------------------- */

  /* `carveLoad` is optional only so that a caller which has not been updated
     still makes a sensible noise: without it the edge simply never sings and
     everything else behaves exactly as before. */
  function ambience(speed, slide, grounded, storm, carveLoad = 0, tumbleSlide = 0, surf = null,
    chatter = 0, lean = 0, rail = null) {
    /* Not gated on `muted`: the master gain is already zero, so the voices
       are silent either way, and the gains have to keep tracking the run —
       frozen at their pre-mute values, unmuting at a standstill replayed a
       third of a second of 120 km/h wind before the ramps caught up. */
    if (!started || !ctx || parked || ctx.state !== 'running') return;

    const ms = performance.now();
    const bodyOn = tumbleSlide > 0;
    const railOn = !!rail;
    // Board and body contacts must reach the ear even between the ordinary
    // 28 Hz control updates. A tumble can leave or reach the snow while the
    // board remains ungrounded, so each contact has its own history.
    if (ms - ambienceAt < 35 && snowContact === grounded && bodyContact === bodyOn
      && railContact === railOn) return;
    ambienceAt = ms;
    snowContact = grounded;
    bodyContact = bodyOn;
    railContact = railOn;

    const t = now();
    const v = clamp01(speed / 42);
    const on = grounded ? 1 : 0;
    const moving = clamp01(speed / 3);
    const contact = on * moving;
    const release = grounded ? 0.05 : 0.025;
    // A mono panner uses equal-power gains (sqrt(1/2) per side at centre),
    // whereas the old mono bus duplicated at unity. Compensate in the two
    // existing gains so centre retains its mix and panning retains its power.
    const snowLevel = snowPan ? Math.SQRT2 : 1;
    // Flow extends well beyond the old 42 m/s audio ceiling. Keep the
    // established loudness, but let the wind and edge continue to brighten
    // with a bounded response: half the extra timbre at 84 m/s, never an
    // unbounded gain or a filter pushed beyond the audible range.
    const over = Math.max(0, speed - 42);
    const fastTimbre = over / (over + 42);

    if (snowPan) {
      // Ground roll is negative on a right carve (rider.js), while Web
      // Audio's pan is positive on the right. Air rotations carry no edge.
      const pan = Math.max(-1, Math.min(1, -lean / RIDER.lean)) * 0.38 * contact;
      snowPan.pan.setTargetAtTime(pan, t, 0.10);
    }

    const ice = surf ? surf.ice : 0;
    const rock = surf ? surf.rock : 0;
    const powder = surf ? surf.powder : 0;

    /* Gusting, computed here rather than with an LFO node because it is two
       sines and a multiply. A wind held at a constant level is a fan; what
       makes it read as weather is that it never quite settles. */
    const gust = 1 + 0.22 * Math.sin(t * 0.71) * Math.sin(t * 0.23 + 1.7);

    // The air. It rises with the square of speed, which is roughly what the
    // real thing does, and it is the one voice a jump does not take away.
    const open = indoors ? 0.45 : 1;
    if (room) room.gain.setTargetAtTime(indoors ? 0.8 : 0, t, 0.08);
    rush.gain.gain.setTargetAtTime((0.04 + v * v * 0.40 + storm * 0.16) * gust * open * (grounded ? 1 : 0.82), t, 0.12);
    rush.filter.frequency.setTargetAtTime(260 + v * v * 1500 + storm * 240 + fastTimbre * 900, t, 0.2);

    // And above it, the whistle: nothing at all until the run is genuinely
    // quick, then a climb. This is the voice the ear reads as speed.
    const fast = Math.max(0, v - 0.45) / 0.55;
    whistle.gain.gain.setTargetAtTime(fast * fast * 0.10 * gust * open * (grounded ? 1 : 0.9), t, 0.15);
    whistle.filter.frequency.setTargetAtTime(950 + fast * 1750 + fastTimbre * 1500, t, 0.25);

    // The board over the ground: higher pitch chatter on ice, deep bass on powder, rougher on rock.
    // An icy edge skipping under load (`chatter`) opens it up and drives it
    // higher — the rattle through the board, heard as well as felt.
    const rattle = clamp01(chatter);
    const rumbleFreq = 95 + v * 200 + ice * 120 - powder * 30 + rock * 150 + rattle * 260 + fastTimbre * 70;
    rumble.gain.gain.setTargetAtTime((0.025 + v * v * 0.17 + rock * 0.08 + rattle * 0.07) * contact, t, grounded ? 0.09 : release);
    rumble.filter.frequency.setTargetAtTime(rumbleFreq, t, 0.15);

    // The edge, holding. High-pitched metallic chime on ice, soft swoosh on powder
    const load = clamp01(carveLoad);
    const edgeFreq = 2300 + load * 2400 + v * 800 + ice * 900 - powder * 400 + fastTimbre * 800;
    edge.gain.gain.setTargetAtTime(load * load * (0.05 + v * 0.22 + ice * 0.06) * contact * snowLevel, t, release);
    edge.filter.frequency.setTargetAtTime(edgeFreq, t, 0.08);

    // The edge, gone. Broad, low slide wash, with higher frequency on ice
    const skid = clamp01(slide / 10);
    const washFreq = 650 + Math.min(slide, 14) * 145 + ice * 350;
    wash.gain.gain.setTargetAtTime((skid * (0.09 + v * 0.15) + rock * 0.10) * contact * snowLevel, t, release);
    wash.filter.frequency.setTargetAtTime(washFreq, t, 0.08);

    // A sliding body is touching snow while the board is still ungrounded.
    // Give its drag the same low-speed fade without waking the board voices;
    // rock scrubbing still requires board contact.
    const drag = clamp01(tumbleSlide / 24);
    const bodyScrape = drag * (0.045 + drag * 0.16) * clamp01(tumbleSlide / 3);
    const rockScrape = rock * (v * 0.15) * contact;
    scrape.gain.gain.setTargetAtTime(bodyScrape + rockScrape, t, grounded || bodyOn ? 0.035 : release);
    scrape.filter.frequency.setTargetAtTime(720 + (drag + rock) * 1500, t, 0.07);

    const wood = railOn && rail.rail.kind === 'log';
    const steel = railOn && rail.rail.kind === 'steel';
    grind.gain.gain.setTargetAtTime(railOn ? (wood ? 0.10 : steel ? 0.17 : 0.12) * (0.4 + v * 0.6) : 0, t, 0.03);
    grindHum.gain.gain.setTargetAtTime(railOn ? (wood ? 0.75 : 0.5) * (0.4 + v * 0.6) : 0, t, 0.04);
    if (railOn) {
      grind.filter.frequency.setTargetAtTime(wood ? 1100 + v * 500 : steel ? 3000 + v * 1900 : 2100 + v * 900, t, 0.05);
      grindHum.filter.frequency.setTargetAtTime(wood ? 150 : steel ? 430 + v * 160 : 240, t, 0.05);
    }
  }

  let roarLevel = 0;
  function avalanche(threat) {
    if (!started || !ctx || parked || ctx.state !== 'running') return;
    // Written when it moves: most of a run has no avalanche in it
    if (Math.abs(threat - roarLevel) < 0.01 && (threat > 0) === (roarLevel > 0)) return;
    roarLevel = threat;
    const t = now();
    roar.gain.gain.setTargetAtTime(threat * threat * 1.5, t, 0.18);
    roar.filter.frequency.setTargetAtTime(75 + threat * threat * 520, t, 0.25);
  }

  /* --- one-shots ------------------------------------------------------- */

  function trackShot(source, gain, start, duration, peak, attack = 0, echo = true) {
    if (valley && echo) gain.connect(valley.send);
    const shot = {
      source, gain, start, peak,
      retiring: false,
      attackEnd: start + attack,
      end: start + duration,
      stop: start + duration + 0.05,
    };
    oneShots.add(shot);
    source.onended = () => {
      oneShots.delete(shot);
      source.disconnect();
      gain.disconnect();
      source.onended = null;
    };
  }

  function retireShots(t) {
    for (const shot of oneShots) {
      // A quick resume must not restore this envelope, and another pause
      // must not extend its fade. Keep it tracked until it ends, though: a
      // browser interruption during the fade needs to retire it immediately.
      if (shot.retiring && ctx.state === 'running') continue;
      shot.retiring = true;
      const gain = shot.gain.gain;
      if (ctx.state !== 'running' || t <= shot.start || t >= shot.stop) {
        // Delayed notes have not sounded yet. An interrupted context is
        // already silent; fading against its frozen clock would save a
        // fragment of the old cue to play on the next resume.
        gain.cancelScheduledValues(t);
        gain.setValueAtTime(0, t);
        shot.source.stop(t);
        continue;
      }
      if (typeof gain.cancelAndHoldAtTime === 'function') {
        gain.cancelAndHoldAtTime(t);
      } else {
        // Older contexts can cancel automation but cannot hold its current
        // value. These two authored envelopes are simple enough to recover
        // that value exactly, including a pause during a tone's attack.
        const level = t < shot.attackEnd
          ? shot.peak * (t - shot.start) / (shot.attackEnd - shot.start)
          : t < shot.end
            ? shot.peak * Math.pow(0.0001 / shot.peak,
              (t - shot.attackEnd) / (shot.end - shot.attackEnd))
            : 0.0001;
        gain.cancelScheduledValues(t);
        gain.setValueAtTime(level, t);
      }
      const stop = Math.min(t + ONE_SHOT_FADE, shot.stop);
      gain.linearRampToValueAtTime(0, stop);
      shot.source.stop(stop);
    }
  }

  /* Both one-shot builders refuse to schedule into a context that is not
     running. A sound scheduled against a suspended clock would sit in the
     queue and all play at once, stale, on the next resume, which is worse
     than the sound simply not happening — and a pause is not the only way
     to get one: a run started from the pad has no user activation, its
     resume is refused, and the game goes on playing into the frozen clock
     until the next key or tap. */
  // Where a sound goes on its way out: straight, or by one ear first
  function towards(pan) {
    if (!pan || !ctx.createStereoPanner) return master;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, now());
    panner.connect(master);
    return panner;
  }

  function tone(freq, endFreq, dur, level, type = 'sine', delay = 0, pan = 0) {
    if (!started || !ctx || parked || ctx.state !== 'running') return;
    const gain = level * EVENT_LEVEL;
    const t = now() + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(towards(pan));
    o.start(t);
    o.stop(t + dur + 0.05);
    trackShot(o, g, t, dur, gain, 0.012);
  }

  function burst(dur, freq, level, type = 'lowpass', sweepTo = null, delay = 0, buffer = null, pan = 0, attack = 0,
    echo = true) {
    if (!started || !ctx || parked || ctx.state !== 'running') return;
    const gain = level * EVENT_LEVEL;
    const t = now() + delay;
    const src = ctx.createBufferSource();
    src.buffer = buffer || brownBuf;
    src.loop = true;
    // Somewhere different in the noise every time, so a run of landings does
    // not play the identical two seconds of grain over and over
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(attack > 0 ? 0 : gain, t);
    if (attack > 0) g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    if (pan !== 0 && ctx.createStereoPanner) {
      try {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t);
        src.connect(f).connect(g).connect(panner).connect(master);
        src.start(t, Math.random() * (NOISE_SECONDS * 0.5));
        src.stop(t + dur + 0.05);
        trackShot(src, g, t, dur, gain, attack, echo);
        return;
      } catch { /* fallback to standard routing */ }
    }
    src.connect(f).connect(g).connect(master);
    src.start(t, Math.random() * (NOISE_SECONDS * 0.5));
    src.stop(t + dur + 0.05);
    trackShot(src, g, t, dur, gain, attack, echo);
  }

  return {
    start,
    ambience,
    indoors(on) { indoors = on; },
    engine(level) {
      if (!started || !ctx || parked || ctx.state !== 'running') return;
      const t = now();
      motor.gain.gain.setTargetAtTime(level * level * 1.1 * (0.85 + 0.15 * Math.sin(t * 23)), t, 0.03);
    },
    avalanche,
    get muted() { return muted; },
    get running() { return started; },
    // Presentation only: the existing gesture retry still owns recovery.
    get needsGesture() {
      return started && !parked && !muted && gestureRetryArmed && ctx?.state === 'suspended';
    },
    // For the debug hatch, and for checking that a suspended context has
    // actually been brought back rather than assumed to be running
    get context() { return ctx; },
    // Where the music joins the mix: ahead of the mute and the limiter
    get output() { return master; },

    // Distant weather has a rounded arrival, never an impact crack. The
    // authored end bounds both the delay and the tail to one rumble, even
    // when adjacent lightning cells strike. Pause retires it with all other
    // one-shots; keeping this deadline cannot queue or replay an old cue.
    thunder(strength = 1) {
      if (!started || !ctx || parked || muted || ctx.state !== 'running') return;
      const t = now(), k = clamp01(strength);
      if (!(k > 0) || t < thunderUntil) return;
      const delay = 0.3, duration = 2;
      // No echo: it is a far-off roll already.
      burst(duration, 190, k * 0.06, 'lowpass', 60, delay, null, 0, 0.2, false);
      thunderUntil = t + delay + duration + 0.05;
    },

    toggleMute() {
      muted = !muted;
      // Ramped, not written: an instantaneous gain step under six running
      // voices is a discontinuity in the waveform — an audible click on
      // every press of M. Twenty milliseconds is below perception as a fade
      // and above it as a pop.
      if (master) {
        if (ctx) master.gain.setTargetAtTime(muted ? 0 : LEVEL, ctx.currentTime, 0.02);
        else master.gain.value = muted ? 0 : LEVEL;
      }
      try { localStorage.setItem('alpen.muted', muted ? '1' : '0'); } catch { /* ignore */ }
      return muted;
    },

    // A pop, not a boing: the board leaves the snow, it does not launch
    jump(power) {
      tone(180 + power * 90, 70, 0.20, 0.18);
      burst(0.13, 2400, 0.10, 'highpass', null, 0, whiteBuf);
    },

    /* The lip pop, confirmed. It plays on top of `jump`, a beat later, so it
       has to be a different material rather than a louder pop: a short,
       bright fifth that rises — a click of the tongue rather than a fanfare,
       because it fires on a timing the player is still in the middle of and
       anything longer would land on top of the spin blips. */
    perfectPop() {
      tone(880, 1320, 0.09, 0.10, 'triangle', 0.015);
      tone(1320, 1760, 0.12, 0.07, 'sine', 0.06);
    },

    /* A run of gates broken. Quiet and falling, the chime's own voice run
       backwards: the ladder the player was climbing just went, and the ear
       should hear it go without being told off. */
    gateMiss() {
      tone(523.25, 392, 0.22, 0.08, 'triangle');
      tone(392, 311.13, 0.26, 0.05, 'sine', 0.09);
    },

    // A synthesized chime for slalom gate streaks. Pitch increases with the streak.
    chime(streak) {
      const baseFreq = 523.25; // C5
      // Pitch goes up a major scale degree approximately (simplified as 1.1x per step)
      const freq = baseFreq * Math.pow(1.122, Math.min(streak - 1, 12));
      tone(freq, freq * 0.95, 0.35, 0.15, 'sine');
      tone(freq * 1.5, freq * 1.45, 0.25, 0.09, 'triangle', 0.05);
    },

    // 100 KM/H Club: Ascending arpeggiated power fanfare
    speedClub() {
      tone(587.33, 620, 0.12, 0.15, 'triangle', 0.00);
      tone(739.99, 780, 0.12, 0.16, 'triangle', 0.07);
      tone(880.00, 930, 0.15, 0.18, 'triangle', 0.14);
      tone(1174.66, 1200, 0.28, 0.22, 'sine', 0.21);
      burst(0.18, 3200, 0.06, 'highpass', null, 0.21, whiteBuf);
    },

    // Alpine descent milestones (1,000m & 5,000m)
    descentMilestone(dist) {
      const base = dist >= 5000 ? 523.25 : 440;
      tone(base, base * 1.02, 0.16, 0.16, 'triangle', 0.00);
      tone(base * 1.25, base * 1.28, 0.16, 0.18, 'triangle', 0.09);
      tone(base * 1.5, base * 1.52, 0.18, 0.20, 'triangle', 0.18);
      tone(base * 2.0, base * 2.0, 0.40, 0.24, 'sine', 0.27);
      if (dist >= 5000) {
        tone(base * 2.5, base * 2.5, 0.45, 0.16, 'sine', 0.29);
        tone(base * 0.5, base * 0.5, 0.50, 0.18, 'triangle', 0.27);
      }
    },

    // Max Flow overdrive shimmer
    flowMax() {
      tone(659.25, 1318.5, 0.35, 0.16, 'triangle', 0.00);
      tone(830.61, 1661.2, 0.35, 0.14, 'sine', 0.06);
      tone(987.77, 1975.5, 0.40, 0.12, 'sine', 0.12);
      burst(0.22, 4200, 0.08, 'highpass', null, 0.05, whiteBuf);
    },

    // Hot Cocoa stop cozy bell chime
    cocoa() {
      tone(392.00, 392.00, 0.25, 0.18, 'sine', 0.00);
      tone(523.25, 523.25, 0.30, 0.20, 'sine', 0.09);
      tone(659.25, 659.25, 0.45, 0.22, 'sine', 0.18);
      tone(783.99, 783.99, 0.55, 0.15, 'sine', 0.27);
    },

    /* A sub-bass thud for heavy stomps. The tone bottoms out at 45 Hz, not
       20: nothing most speakers own reproduces 20 Hz, so the tail of the old
       sweep was pure cone excursion — rattle, not bass. And it sits a step
       under the old level because it plays *on top of* `land`, which is
       already the loudest mix in the file; the pair used to sum well past
       clipping on every big landing. */
    stomp(intensity) {
      const k = clamp01(intensity);
      tone(80 + k * 40, 45, 0.35 + k * 0.2, 0.16 + k * 0.10, 'sine', 0);
      burst(0.3, 1200 + k * 800, 0.09 + k * 0.06, 'lowpass', 150);
    },

    /* Everything the snow takes, all at once.

       It used to be one number over eighteen, which meant a two-metre drop
       and a cliff arrived at the ear as very nearly the same event. The
       weight is now judged against the physics' own thresholds — `softImpact`
       is where the legs stop absorbing it and `hardImpact` is where the
       rider stops surviving it — so the sound and the body agree about what
       a heavy landing is instead of each holding a private opinion.

       Three layers, and which of them are present is the information. Snow
       always. A thump once there is any weight behind it. And under a real
       impact, a sub that arrives a hair late and a crack of broken crust on
       top, which together are the difference between landing and hitting. */
    land(impact) {
      const k = clamp01(impact / RIDER.hardImpact);
      const soft = clamp01(impact / RIDER.softImpact);
      burst(0.20 + k * 0.36, 700 + k * 1400, 0.10 + k * 0.36, 'lowpass', 170);
      tone(115 + k * 95, 38, 0.13 + k * 0.17, 0.10 + k * 0.20);
      if (soft > 0.45) {
        tone(64, 26, 0.22 + k * 0.24, 0.05 + k * 0.15, 'sine', 0.01);
        burst(0.10 + k * 0.12, 3200, 0.03 + k * 0.09, 'highpass', null, 0.015, whiteBuf);
      }
      // The powder coming back down, a beat behind the rider
      if (soft > 0.8) burst(0.30 + k * 0.3, 1800, 0.05 + k * 0.08, 'bandpass', 600, 0.09, whiteBuf);
    },

    // Rising blips, one per half rotation, so a 720 sounds like a 720
    trick(step) {
      tone(520 * Math.pow(1.16, step), 700 * Math.pow(1.16, step), 0.10, 0.10, 'triangle');
    },

    combo(mult) {
      tone(440 * Math.pow(1.06, mult), 880 * Math.pow(1.06, mult), 0.18, 0.09, 'triangle');
      tone(660 * Math.pow(1.06, mult), 1320, 0.16, 0.05, 'sine', 0.05);
    },

    /* A fall is a sequence rather than a louder landing: broken crust first,
       then the weight of the body, then snow and clothing scraping away.
       `impact` is the same m/s value the physics used to throw the rider, so
       a soft washout and a high-speed collision share a sound family without
       ever being mistaken for the same event. */
    crash(impact = RIDER.softImpact, cause = 'land') {
      const k = clamp01(Math.max(0, impact) / RIDER.hardImpact);
      const weight = 0.28 + k * 0.72;

      // Crust and powder at the contact point.
      burst(0.18 + k * 0.28, 1050 + k * 1250,
        0.10 + weight * 0.34, 'lowpass', 170);
      burst(0.09 + k * 0.11, 2900 + k * 1700,
        0.025 + weight * 0.085, 'highpass', null, 0.008, whiteBuf);

      // The body arrives just after the snow, with a clean sub rather than
      // the buzzy sawtooth that made the old crash sound like an alarm.
      tone(104 + k * 54, 31, 0.18 + k * 0.25,
        0.055 + weight * 0.14, 'sine', 0.012);
      if (k > 0.32) tone(58, 25, 0.30 + k * 0.20, 0.04 + k * 0.10, 'sine', 0.025);

      // A hard obstacle adds the short clack of board/bindings; a landing
      // bail stays all snow and body.
      if ((cause === 'hit' || cause === 'bear') && k > 0.2) {
        tone(310 + k * 180, 92, 0.095 + k * 0.06,
          0.035 + k * 0.07, 'triangle', 0.006);
      }

      // Loose powder and clothing dragging away from the first hit.
      burst(0.24 + k * 0.56, 1750 + k * 850,
        0.035 + weight * 0.10, 'bandpass', 620, 0.065, whiteBuf);
    },

    /* Secondary contacts during the ragdoll. A short gate prevents closely
       spaced terrain samples from becoming a machine-gun while preserving
       distinct, diminishing thumps as the rider actually bounces. */
    bodyImpact(impact) {
      if (!started || !ctx || parked || ctx.state !== 'running') return;
      const t = now();
      if (t - lastBodyImpact < 0.11) return;
      lastBodyImpact = t;
      const k = clamp01(Math.max(0, impact) / (RIDER.hardImpact * 0.7));
      if (k < 0.06) return;
      burst(0.10 + k * 0.16, 780 + k * 720,
        0.035 + k * 0.12, 'lowpass', 155);
      tone(88 + k * 38, 32, 0.12 + k * 0.13,
        0.025 + k * 0.075, 'sine', 0.006);
      if (k > 0.38) {
        burst(0.08 + k * 0.08, 3100, 0.018 + k * 0.05,
          'highpass', null, 0.004, whiteBuf);
      }
    },

    // Rear boot through soft snow: a short granular scrape with just enough
    // low body to make the plant feel weight-bearing rather than decorative.
    push(strength = 1) {
      const k = clamp01(strength);
      burst(0.11 + k * 0.08, 2100, 0.035 + k * 0.055,
        'bandpass', 720, 0, whiteBuf);
      tone(92, 48, 0.10, 0.018 + k * 0.022, 'sine', 0.012);
    },

    // A near miss is a whoosh past the ear, and the only reward for taking
    // a line close enough to a tree to regret it
    whoosh(pan = 0) {
      burst(0.28, 700, 0.34, 'bandpass', 2600, 0, whiteBuf, pan, 0.06);
    },

    railOn(kind, fromAir) {
      const hit = fromAir ? 1 : 0.55;
      if (kind === 'log') {
        tone(170, 92, 0.13, 0.20 * hit, 'triangle');
        burst(0.09, 900, 0.16 * hit, 'bandpass', 420);
      } else {
        const f = kind === 'steel' ? 1240 : 720;
        tone(f, f * 0.985, 0.34, 0.075 * hit, 'triangle');
        tone(f * 1.51, f * 1.49, 0.22, 0.045 * hit, 'sine', 0.004);
        burst(0.06, 3400, 0.13 * hit, 'bandpass', 2200, 0, whiteBuf);
        tone(150, 70, 0.12, 0.13 * hit, 'sine');
      }
    },

    railOff(kind) {
      if (kind === 'log') burst(0.10, 700, 0.10, 'bandpass', 300);
      else tone(kind === 'steel' ? 1560 : 900, kind === 'steel' ? 1530 : 880, 0.26, 0.05, 'triangle');
    },

    // The slab letting go: a dry report, then the weight starting to move
    avalancheCrack() {
      burst(0.10, 2600, 0.30, 'bandpass', 900, 0, whiteBuf);
      tone(210, 48, 0.30, 0.26, 'triangle');
      burst(0.7, 420, 0.28, 'lowpass', 90, 0.05);
      burst(2.6, 150, 0.26, 'lowpass', 60, 0.35, null, 0, 0.6);
    },

    avalancheEscaped() {
      for (const [f, at] of [[392, 0], [523.25, 0.09], [659.25, 0.18], [783.99, 0.27], [1046.5, 0.38]]) {
        tone(f, f, 0.5, 0.15, 'triangle', at);
        tone(f * 2, f * 2, 0.35, 0.04, 'sine', at + 0.01);
      }
    },

    // Most of a kilometre off: a soft thump well after the flash, and crackle
    firework(pan = 0) {
      burst(0.8, 190, 0.17, 'lowpass', 60, 0.9, null, pan, 0.01);
      for (let i = 0; i < 5; i++) {
        burst(0.05, 2400 + i * 300, 0.022, 'bandpass', 1500, 1.25 + i * 0.09 + Math.random() * 0.06, whiteBuf, pan, 0, false);
      }
    },

    // Two rough voices a fifth apart, sliding down, and the breath behind them
    yetiRoar(level, pan = 0) {
      for (const [f, at] of [[128, 0], [133, 0.02], [192, 0.05], [71, 0]]) {
        tone(f * 1.25, f * 0.62, 0.55 + level * 0.65, 0.13 * level, 'sawtooth', at);
      }
      burst(0.5 + level * 0.7, 900, 0.34 * level, 'bandpass', 320, 0, null, pan, 0.07);
      burst(0.4 + level * 0.6, 240, 0.30 * level, 'lowpass', 90, 0.04, null, pan, 0.05);
    },

    yetiStep(pan = 0) {
      burst(0.13, 260, 0.20, 'lowpass', 70, 0, null, pan, 0, false);
      burst(0.10, 1500, 0.07, 'bandpass', 700, 0.02, whiteBuf, pan, 0, false);
    },

    yetiLand() {
      tone(92, 36, 0.32, 0.26, 'sine');
      burst(0.45, 700, 0.30, 'lowpass', 120);
      burst(0.55, 2600, 0.12, 'bandpass', 900, 0.03, whiteBuf);
    },

    // A small crowd, outdoors: breath through a few open vowels, and a bell
    cheer(level) {
      for (const [f, at] of [[620, 0], [900, 0.07], [1250, 0.13], [760, 0.3]]) {
        burst(0.9 + level * 0.7, f * 1.5, 0.05 + 0.07 * level, 'bandpass', f, at);
      }
      for (let i = 0; i < 5; i++) {
        tone(1830 + (i % 2) * 260, 1810, 0.10, 0.012 + 0.014 * level, 'triangle', 0.1 + i * 0.13);
      }
    },

    goal() {
      for (const [f, at] of [[587.33, 0], [739.99, 0.1], [880, 0.2], [1174.66, 0.32]]) {
        tone(f, f, 0.6, 0.11, 'triangle', at);
        tone(f * 3, f * 3, 0.25, 0.012, 'sine', at);
      }
    },

    // The church down in the valley: a struck bell is a hum, a minor third
    // and a few partials that die at their own rates, heard from far off.
    bell(strokes) {
      for (let i = 0; i < strokes; i++) {
        const at = i * 1.7;
        for (const [ratio, level, last] of [[0.5, 0.5, 3.4], [1, 0.7, 2.6], [1.19, 0.5, 2],
          [1.5, 0.3, 1.5], [2, 0.45, 1.2], [2.67, 0.14, 0.6]]) {
          tone(349.2 * ratio, 349.2 * ratio, last, 0.034 * level, 'sine', at);
        }
      }
    },

    // The mountain when nothing is happening: a pair of choughs by day, an
    // owl at night, and in a wind a trunk that creaks. All of it far off.
    chough(pan) {
      for (const [at, f, level] of [[0, 3300, 0.034], [0.21, 3150, 0.028], [0.9, 3500, 0.014], [1.08, 3380, 0.012]]) {
        tone(f, f * 0.62, 0.17, level, 'triangle', at, pan);
        tone(f * 1.52, f * 0.94, 0.12, level * 0.3, 'sine', at, pan);
      }
    },

    owl(pan) {
      for (const [at, dur, level] of [[0, 0.75, 0.05], [2.1, 0.16, 0.022], [2.42, 0.14, 0.03], [2.66, 1.1, 0.055]]) {
        tone(610, 560, dur, level, 'sine', at, pan);
        tone(1220, 1120, dur * 0.7, level * 0.12, 'sine', at, pan);
      }
    },

    creak(pan) {
      for (let i = 0, at = 0; i < 11; i++) {
        burst(0.035, 420 + i * 26, 0.05 + 0.03 * Math.sin(i * 0.3), 'bandpass', 300, at, null, pan, 0, false);
        at += 0.045 + 0.05 * Math.abs(i - 5) / 5;
      }
    },

    thud() {
      burst(0.18, 500, 0.16, 'lowpass', 160);
    },

    quiet() {
      if (!started || !ctx) return;
      const t = now();
      for (let i = 0; i < voices.length; i++) voices[i].gain.gain.setTargetAtTime(0, t, 0.06);
      // Long chimes and crash tails must finish before the context parks,
      // rather than freezing mid-note and returning after the menu closes.
      retireShots(t);
      if (valley) {
        valley.out.gain.cancelScheduledValues(t);
        valley.out.gain.setTargetAtTime(0, t, 0.02);
      }
      ambienceAt = -Infinity;
      snowContact = null;
      bodyContact = null;
      roarLevel = 0;
      /* Then stop the whole machine. A paused game used to keep six sources
         looping into gains of zero — the audio thread doing full-time work to
         produce silence — for as long as the curtain was up or the tab was in
         the background. The suspend waits out the fade above first, because
         suspending mid-ramp freezes the ramp and the pause arrives as a
         click; and it checks `parked` again when the timer lands, because a
         resume inside those few hundred milliseconds has already made the
         suspension wrong. */
      parked = true;
      parkReady = false;
      disarmGestureResume();
      clearTimeout(parkTimer);
      parkTimer = setTimeout(() => {
        if (!parked) return;
        // A late resume fulfillment must also park, but only once the
        // existing loop fade has had its full window to finish.
        parkReady = true;
        suspendParked();
      }, 350);
    },
  };
}
