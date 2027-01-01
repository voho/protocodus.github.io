// The sound of an engine, computed on the audio thread from the gas inside it.
// Every cylinder lets its pressure out through a valve into its own header
// pipe. The pulses meet in the collector, pass the turbine and leave through
// the tailpipe, and the echoes between the pipe ends give each car its voice.
// Nothing here is a loop: no two strokes burn alike. The filters are set for
// 48 kHz, the rate that audio.js opens.
// The lift-off, the spark cut, the burns that depend on the one before, the
// throttle punch, the pipes that detune as they cool and the drive that rises
// with revs and throttle follow the approach of
// https://github.com/rawcommit-dev/engine-sound-synth
const SPEED = 540; // of sound in the exhaust gas at full power, m/s
const TAU = 2 * Math.PI;

// `fire` is when each cylinder fires, as a share of two crank turns, and
// `header` the length of its pipe in metres, in the same order. The pipes from
// the turbine back, and what they let through, were fitted to the spectrum of
// recordings of the real cars. `drive` is how hard the exhaust overloads, `growl`
// and `edge` the notes in Hz that it stresses at idle and at the redline, and
// `scream` how much the top of the revs sings.
const ENGINES = {
  // Both cylinders of one bank fire in a row, and the pipes of the other bank
  // cross under the block: the boxer's offbeat rumble.
  subaru: {
    fire: [0, 0.25, 0.5, 0.75], header: [0.42, 0.5, 1.12, 1.24], charge: [1, 0.95, 0.9, 0.97],
    turbine: 0.85, churn: 1.1, downpipe: 2.69, box: 0.55, wool: 0.92, tail: 0.34, jet: 3.3, volume: 0.72,
    plenum: 118, block: [780, 1240, 1980, 3150], teeth: [13, 17, 21, 24, 27], afterburn: 1,
    drive: 5, growl: 420, edge: 1500, scream: 0.6,
  },
  lancia: {
    fire: [0, 0.25, 0.5, 0.75], header: [0.31, 0.24, 0.36, 0.27], charge: [1, 0.93, 1.04, 0.96],
    turbine: 0.4, churn: 1.1, downpipe: 1.39, box: 0.32, wool: 0.92, tail: 0.34, jet: 2, volume: 0.9,
    plenum: 142, block: [920, 1430, 2350, 3700], teeth: [12, 16, 19, 23, 26], afterburn: 1.2,
    drive: 6, growl: 600, edge: 2100, scream: 1,
  },
  // Five cylinders fire 144 degrees apart, so the pulses never line up with the crank.
  audi: {
    fire: [0, 0.2, 0.4, 0.6, 0.8], header: [0.45, 0.6, 0.52, 0.7, 0.48], charge: [1, 0.94, 1.05, 0.9, 1.02],
    turbine: 0.4, churn: 1.2, downpipe: 1.72, box: 0.25, wool: 0.43, tail: 0.31, jet: 2.8, volume: 1.05,
    plenum: 131, block: [860, 1350, 2150, 3400], teeth: [12, 17, 20, 25, 29], afterburn: 1.8,
    drive: 6.5, growl: 700, edge: 2500, scream: 1.4,
  },
  // A long iron four with a big single pipe: lower and gruffer than the Delta.
  mitsubishi: {
    fire: [0, 0.25, 0.5, 0.75], header: [0.36, 0.3, 0.4, 0.33], charge: [1, 0.94, 1.03, 0.96],
    turbine: 0.6, churn: 1.1, downpipe: 2.1, box: 0.45, wool: 0.85, tail: 0.34, jet: 2.8, volume: 0.85,
    plenum: 128, block: [840, 1320, 2100, 3350], teeth: [12, 17, 21, 24, 28], afterburn: 1.4,
    drive: 5.6, growl: 520, edge: 1800, scream: 0.8,
  },
  // A short pipe from an engine right behind the seats: a hard, busy four.
  peugeot: {
    fire: [0, 0.25, 0.5, 0.75], header: [0.34, 0.29, 0.38, 0.31], charge: [1, 0.95, 1.03, 0.94],
    turbine: 0.5, churn: 1.15, downpipe: 1.18, box: 0.28, wool: 0.7, tail: 0.3, jet: 2.4, volume: 0.92,
    plenum: 150, block: [960, 1500, 2450, 3850], teeth: [12, 16, 20, 23, 27], afterburn: 1.5,
    drive: 6.2, growl: 640, edge: 2300, scream: 1.2,
  },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ramp = (v, from, to) => clamp((v - from) / (to - from), 0, 1);
// Share of the critical flow that a pressure ratio drives through an opening.
const throttled = (ratio) => (ratio < 0.5 ? 1 : 2 * Math.sqrt(Math.max(0, ratio * (1 - ratio))));

// Of the gap to a new value, what a filter closes in one sample.
const share = (cutoff) => 1 - Math.exp((-TAU * cutoff) / sampleRate);

// The speed of sound follows the root of the temperature: how much longer than
// at full power a wave travels through gas of this heat, 0 to 1 for 290 to 890 C.
const FULL_HEAT = 0.87;
const stretched = (heat) => Math.sqrt((560 + 600 * FULL_HEAT) / (560 + 600 * heat));

// Two waves that pass each other in a pipe. `out` and `back` are what arrives
// at the far and at the near end; the walls take a little off the top.
class Pipe {
  constructor(metres, loss, cutoff) {
    this.delay = (metres / SPEED) * sampleRate;
    this.size = Math.ceil(this.delay * stretched(0)) + 2;
    this.away = new Float32Array(this.size);
    this.home = new Float32Array(this.size);
    this.at = 0;
    this.loss = loss;
    this.soft = share(cutoff);
    this.out = this.back = 0;
  }
  read(stretch) {
    let from = this.at - this.delay * stretch;
    if (from < 0) from += this.size;
    const i = from | 0, next = i + 1 === this.size ? 0 : i + 1, part = from - i;
    const away = this.away[i] + part * (this.away[next] - this.away[i]);
    const home = this.home[i] + part * (this.home[next] - this.home[i]);
    this.out += this.soft * (away * this.loss - this.out);
    this.back += this.soft * (home * this.loss - this.back);
  }
  write(away, home) {
    this.away[this.at] = away;
    this.home[this.at] = home;
    if (++this.at === this.size) this.at = 0;
  }
}

// A resonance, as loud as what strikes it.
class Mode {
  constructor(frequency, seconds) {
    const r = Math.exp(-1 / (seconds * sampleRate));
    this.a = 2 * r * Math.cos((TAU * frequency) / sampleRate);
    this.b = -r * r;
    this.gain = Math.sin((TAU * frequency) / sampleRate);
    this.y = this.z = 0;
  }
  run(x) {
    const y = this.gain * x + this.a * this.y + this.b * this.z;
    this.z = this.y;
    return (this.y = y);
  }
}

// The part of a sound around one frequency, which may move while it plays.
class Band {
  constructor() {
    this.a = this.b = 0;
  }
  tune(frequency, q) {
    const g = Math.tan((Math.PI * frequency) / sampleRate);
    this.damp = 1 / q;
    this.scale = 1 / (1 + g * (g + this.damp));
    this.g = g;
  }
  run(x) {
    const band = this.scale * (this.a + this.g * (x - this.b)), low = this.b + this.g * band;
    this.a = 2 * band - this.a;
    this.b = 2 * low - this.b;
    return band * this.damp;
  }
}

class EngineVoice extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = (name, defaultValue, minValue, maxValue) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' });
    return [k('rpm', 980, 200, 14000), k('load', 0, 0, 1), k('boost', 0, 0, 1), k('bang', 0, 0, 1), k('cut', 0, 0, 1), k('speed', 0, 0, 120), k('gear', 0, 0, 5)];
  }

  constructor({ processorOptions }) {
    super();
    this.seed = 48271;
    this.build(processorOptions.car);
    this.port.onmessage = ({ data }) => this.build(data);
  }

  build(car) {
    const spec = (this.spec = ENGINES[car]);
    this.cylinders = spec.fire.map((fire, i) => ({
      phase: 1 - fire, charge: spec.charge[i], pipe: new Pipe(spec.header[i], 0.985, 9000), pressure: 1, valve: 0, burn: 1, lit: true,
    }));
    this.collector = new Pipe(0.22, 0.98, 8000);
    this.downpipe = new Pipe(spec.downpipe, 0.93, 5200);
    this.box = new Pipe(spec.box, spec.wool, 7000);
    this.tail = new Pipe(spec.tail, 0.97, 9000);
    this.block = spec.block.map((f, i) => new Mode(f, 0.0016 - i * 0.0003));
    this.plenum = [new Mode(spec.plenum, 0.008), new Mode(spec.plenum * 3.4, 0.003)];
    this.driveline = new Mode(105, 0.014);
    this.soft = share(12000);
    this.near = share(45);
    this.far = share(8000);
    this.heat = 0.35;
    this.stretch = stretched(this.heat);
    this.fuelled = 1;
    this.closed = this.before = this.eased = this.streak = this.limiter = this.hunt = this.pace = 0;
    this.swing = this.drift = this.bang = this.flame = this.flash = this.fuel = 0;
    this.swirl = this.eddy = this.turbine = this.mouth = this.exit = 0;
    this.ears = [0, 1].map(() => ({ hiss: 0, low: 0, air: 0, last: 0, rasp: 0, still: 0, sing: new Band(), tone: new Band() }));
    this.airbox = new Band();
    this.breath = this.clatter = this.shake = this.input = this.wheel = this.shaft = this.rush = this.rushLow = 0;
    this.fade = 0.0016;
    this.loud = 1e-6;
  }

  noise() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0;
    return this.seed / 2147483648;
  }

  hear(ear, flow, jet, bright, dull) {
    ear.hiss += bright * (jet - ear.hiss);
    ear.low += dull * (ear.hiss - ear.low);
    ear.air += this.far * (flow + ear.hiss - ear.low - ear.air);
    return ear.air;
  }

  // The exhaust overloads like a loudspeaker near its limit: harder with
  // throttle and revs. Working out the point between two samples as well keeps
  // the new overtones from folding back as whistles.
  shout(ear, clean, drive, makeup, sing, tone) {
    const x = clean + sing * ear.sing.run(clean);
    const lean = 0.25, rest = Math.tanh(lean);
    const between = Math.tanh(drive * 0.5 * (x + ear.last) + lean) - rest, now = Math.tanh(drive * x + lean) - rest;
    ear.last = x;
    const y = 0.5 * between + 0.25 * (now + ear.rasp);
    ear.rasp = now;
    // Leaning to one side also shifts the middle, which must not reach the speakers.
    ear.still += 0.003 * (y - ear.still);
    // Some of the clean sound keeps the bass and the air that the overload eats.
    return makeup * (y - ear.still + tone * ear.tone.run(y)) + 0.55 * clean;
  }

  process(_, outputs, parameters) {
    const [[left, right], [bay]] = outputs;
    const { spec, cylinders, collector, downpipe, box, tail } = this;
    const [rpm, load, boost, bang, cut, speed, gear] = ['rpm', 'load', 'boost', 'bang', 'cut', 'speed', 'gear'].map((name) => parameters[name][0]);
    const n = cylinders.length, dt = 1 / sampleRate, span = left.length * dt;
    const idle = 1 - ramp(rpm, 1150, 1900), overrun = (1 - ramp(load, 0.04, 0.2)) * ramp(rpm, 2300, 3000);
    // A cylinder on a closed throttle holds less than the outside air, and draws the pipe's gas back in.
    const rest = 0.66 + 0.42 * idle, full = load * (1.5 + 2.9 * boost);
    const uneven = 0.05 + 0.05 * idle + 0.03 * (1 - load);
    // The charge that rushes in as the throttle snaps open burns hardest.
    this.eased += (load - this.eased) * span * 7;
    const punch = 1 + 0.65 * Math.max(0, load - this.eased);
    // Off the throttle the engine first burns late, into the open valve. Then the
    // fuel stops, one cylinder after another, and they only pump air.
    const coasting = load < 0.04 && rpm > (this.closed > 0.12 ? 1200 : 1420);
    this.closed = coasting ? this.closed + span : 0;
    const starved = this.closed > 0.12;
    this.fuelled += ((starved ? 0 : 1) - this.fuelled) * span * (starved ? 9 : 25);
    const late = coasting ? 0.45 * ramp(rpm, 1420, 3000) : 0;
    const push = full * punch + 0.22 * idle + late;
    // The gas warms the pipes in a second and they take three to cool.
    const heat = 0.25 + (0.42 * load + 0.25 * ramp(rpm, 1000, 7000) + 0.6 * late) * this.fuelled;
    this.heat += (heat - this.heat) * span * (heat > this.heat ? 0.8 : 0.3);
    const lengthen = (stretched(this.heat) - this.stretch) / left.length;
    // The rev limiter drops most sparks 22 times a second.
    const dropping = this.limiter > 0.55;
    this.limiter = cut > 0.5 ? (this.limiter + 22 * span) % 1 : 0;
    if (!dropping && this.limiter > 0.55) this.swing -= 0.014;
    // Slack in the gears takes up when the engine changes from pulling to braking, and back.
    let knocked = gear > 0 && load > 0.2 !== this.before > 0.2 ? 1 : 0;
    this.before = load;
    // Fuel that wets the ports under power keeps popping for a second or two after a lift.
    this.fuel += (load - this.fuel) * span * (load > this.fuel ? 4 : 0.7);
    // Metal parts strike and rattle for a millisecond or two.
    const settle = 1 - dt / 0.0014;
    const tap = 0.2 + 0.2 * ramp(rpm, 800, 7000);
    const burble = 1.6 * overrun * this.fuel;
    // It takes hot pipes to light, and one pop lights the next.
    const pops = 0.045 * spec.afterburn * overrun * this.fuel * ramp(this.heat, 0.3, 0.6);
    if (bang > 0 && !this.bang) {
      this.flame = 0.16 * bang;
      this.streak = 1;
    }
    this.bang = bang;
    this.drift += 0.002 * this.noise() - 0.02 * this.drift;
    // The idle control chases its own corrections, about once a second.
    this.pace += span * (48 * (1.5 * idle * this.drift - this.hunt) - 6.2 * this.pace);
    this.hunt += span * this.pace;

    // What turns with the road and the turbine.
    const whistle = 900 + 1500 * boost + 0.07 * rpm;
    const pinion = (speed / (TAU * 0.315)) * 4.1, tooth = gear > 0 ? spec.teeth[gear - 1] : 15;
    // Reverse is the loud one.
    const torque = ramp(speed, 0.5, 14) * (0.3 + 0.7 * Math.max(load, 0.5 * overrun)) * (gear > 0 ? 1 : 2.5);
    const spool = boost * (0.35 + 0.65 * load);
    // The jet hisses higher as the gas leaves faster.
    const gale = 0.2 + 0.8 * Math.min(1, ((0.22 + 0.78 * load) * rpm) / 5500);
    const bright = share(4160 * gale), dull = share(390 * gale);
    // An ear, or a microphone, evens out most of the distance between idle and full power.
    const level = spec.volume / (this.loud + 1e-7) ** 0.35;

    const revs = ramp(rpm, 1200, 7000), effort = load * (0.35 + 0.65 * revs);
    const drive = 1.2 + spec.drive * effort;
    // A driven sound is louder; this gives most of that back.
    const makeup = 0.42 / drive ** 0.62;
    const sing = 2.2 * spec.scream * load * ramp(revs, 0.55, 1), tone = 0.5 + 1.5 * effort;
    for (const ear of this.ears) {
      ear.sing.tune(Math.min(5000, (rpm / 120) * n * 4), 1.4);
      ear.tone.tune(spec.growl * (spec.edge / spec.growl) ** revs, 0.8);
    }
    this.airbox.tune(spec.plenum * (2.6 + 2.4 * revs), 2.2);
    const roar = 0.6 * load * (0.4 + 0.6 * revs);

    for (let s = 0; s < left.length; s++) {
      const turn = (rpm / 120) * dt * (1 + this.swing + this.drift + this.hunt);
      this.swing *= 1 - 14 * dt;
      const white = this.noise();
      const stretch = (this.stretch += lengthen);
      collector.read(stretch); downpipe.read(stretch); box.read(stretch); tail.read(stretch);

      let arriving = 0, knock = 0, slam = 0, breath = 0;
      for (let c = 0; c < n; c++) {
        const cylinder = cylinders[c], pipe = cylinder.pipe;
        pipe.read(stretch);
        const before = cylinder.phase;
        let phase = before + turn;
        if (phase >= 1) {
          // Fires. Each charge burns a little differently, and an idling engine nearly misses some.
          phase -= 1;
          const luck = this.noise() + this.noise() + this.noise();
          // What a weak burn leaves behind feeds the next one in the same cylinder.
          const leftover = cylinder.lit ? 0.35 * (1 - load) ** 2 * (1 - cylinder.burn) : 0;
          cylinder.burn = Math.max(0.1, 1 + uneven * luck + leftover);
          if (idle > 0.5 && this.noise() > 0.93) cylinder.burn *= 0.6;
          const dropped = this.limiter > 0.55 && this.noise() < 0.4;
          cylinder.lit = !dropped && (this.fuelled > 0.99 || Math.abs(this.noise()) < this.fuelled);
          // A dropped charge goes unburnt into the hot pipe.
          if (dropped && this.noise() > 0.6) this.flame = 0.05 * spec.afterburn;
          if (cylinder.lit) {
            this.swing += (cylinder.burn - 1) * (0.003 + 0.012 * idle);
            knock += (0.12 + 0.88 * load) * cylinder.burn;
          }
        }
        cylinder.phase = phase;
        let flow = 0;
        if (phase > 0.19 && phase < 0.53) {
          if (before <= 0.19) {
            cylinder.pressure = rest + (cylinder.lit ? push * cylinder.burn * cylinder.charge : 0) + burble * Math.max(0, this.noise()) ** 2;
            if (Math.abs(this.noise()) < pops * (1 + 4 * this.streak)) {
              this.flame = 0.02 + 0.07 * this.noise() ** 2;
              this.streak = Math.min(1, this.streak + 0.45);
            } else this.streak *= 0.7;
          }
          const lift = Math.sin((Math.PI * (phase - 0.19)) / 0.34) ** 2;
          // Volume above the piston, and how fast the piston changes it.
          const angle = 2 * TAU * phase, volume = 0.13 + 0.5 * (1 - Math.cos(angle));
          const squeeze = Math.sin(angle) * TAU * turn;
          const inside = Math.max(0.1, cylinder.pressure * (1 - (1.33 * squeeze) / volume));
          const outside = Math.max(0.1, 1 + cylinder.valve);
          const high = Math.max(inside, outside), gap = Math.max(0.002, Math.abs(inside - outside));
          const opening = (lift * high * throttled(1 - gap / high)) / gap;
          // Solved together with the pressures that the flow itself changes, or the valve would buzz.
          const drain = (1.33 * 5200 * dt) / volume;
          flow = (opening * (inside - 1 - 1.94 * pipe.back)) / (1 + opening * (0.32 + drain));
          cylinder.pressure = inside - drain * flow;
          // The jet past a barely open valve is rough.
          flow *= 1 + 0.5 * white * (1 - lift);
        } else if (before < 0.53 && phase >= 0.53) knock += 1.15 * tap;
        if (phase > 0.47 && phase < 0.8) {
          const lift = Math.sin((Math.PI * (phase - 0.47)) / 0.33);
          breath += lift * lift;
        } else if (before < 0.8 && phase >= 0.8) {
          // The column of air runs into the closed valve.
          knock += tap;
          slam += 1 + 0.6 * this.noise();
        }
        const away = pipe.back * 0.94 + 0.32 * flow;
        cylinder.valve = away + pipe.back;
        cylinder.away = away;
        arriving += pipe.out;
      }

      // Unburnt fuel lights up in the hot collector.
      if (this.flame > 0) {
        this.flash += this.flame;
        this.fade = 0.0011 + 0.0009 * (1 + this.noise());
        this.flame = 0;
      }
      this.flash *= 1 - dt / this.fade;
      const burst = this.flash * (1 + 0.8 * white);

      const joint = (2 * (arriving + 1.8 * collector.back)) / (n + 1.8) + burst;
      for (let c = 0; c < n; c++) cylinders[c].pipe.write(cylinders[c].away, joint - cylinders[c].pipe.out);
      // The turbine lets part of each pulse through and rounds it off.
      this.swirl += 0.07 * (white - this.swirl);
      this.eddy += 0.012 * (this.swirl - this.eddy);
      this.turbine += this.soft * (collector.out * (1 + spec.churn * (this.swirl - this.eddy)) - this.turbine);
      const through = spec.turbine * this.turbine + (1 - spec.turbine) * downpipe.back;
      collector.write(joint - collector.back, (1 - spec.turbine) * collector.out + 0.4 * downpipe.back);
      // Silencer: a wider chamber between two pipes.
      const inlet = (2 * (downpipe.out + 3 * box.back)) / 4, outlet = (2 * (3 * box.out + tail.back)) / 4;
      downpipe.write(through, inlet - downpipe.out);
      box.write(inlet - box.back, outlet - box.out);
      // The open end throws most of the bass back up the pipe.
      this.mouth += 0.24 * (tail.out - this.mouth);
      const echo = -0.88 * this.mouth, stream = tail.out - echo;
      tail.write(outlet - tail.back, echo);

      // What leaves is heard as the change of flow, with the hiss of the jet on top.
      this.exit += this.near * (stream - this.exit);
      // The jet is wide and ragged, so each ear hears its own hiss.
      const flow = stream - this.exit, jet = spec.jet * (stream * stream + 0.03 * Math.abs(stream));
      const air = this.hear(this.ears[0], flow, jet * white, bright, dull);
      this.loud += (air * air - this.loud) * dt * 5;
      left[s] = this.shout(this.ears[0], level * air, drive, makeup, sing, tone);
      right[s] = this.shout(this.ears[1], level * this.hear(this.ears[1], flow, jet * this.noise(), bright, dull), drive, makeup, sing, tone);

      this.breath += 0.3 * (white * breath - this.breath);
      const gulp = (0.1 + 0.9 * load) * (2.4 * this.breath + 9 * slam);
      let mechanical = 0;
      this.clatter = this.clatter * settle + knock;
      const strike = (this.clatter + 0.03) * white;
      for (const mode of this.block) mechanical += mode.run(strike);
      // The teeth of the chosen gear and of the final drive. Gears never run
      // quite true, so the note shivers, and swells once a turn.
      this.input = (this.input + (rpm / 60) * dt) % 1;
      this.wheel = (this.wheel + pinion * dt) % 1;
      this.shake += 0.012 * (white - this.shake);
      const shiver = 14 * this.shake, mesh = TAU * tooth * this.input + shiver, crown = TAU * 9 * this.wheel + 0.7 * shiver;
      const whine = torque * ((0.8 + 0.4 * Math.sin(TAU * this.input) + 0.7 * shiver) * (Math.sin(mesh) + 0.35 * Math.sin(2 * mesh + 1))
        + (0.9 + 0.5 * Math.sin(TAU * this.wheel) - 0.7 * shiver) * (Math.sin(crown) + 0.5 * Math.sin(2 * crown + 0.4) + 0.25 * Math.sin(3 * crown)));
      // The compressor, chopped by the gulps of the cylinders.
      this.shaft = (this.shaft + whistle * dt) % 1;
      this.rush += 0.3 * (white - this.rush);
      this.rushLow += 0.1 * (this.rush - this.rushLow);
      const turbo = spool * (0.6 + 0.4 * breath) * (0.5 * boost * Math.sin(TAU * this.shaft + shiver) + 1.6 * (this.rush - this.rushLow));
      bay[s] = 0.007 * (this.plenum[0].run(gulp) + 0.6 * this.plenum[1].run(gulp)) + roar * this.airbox.run(gulp) + 0.022 * mechanical + 0.06 * whine + 0.1 * turbo + 0.25 * this.driveline.run(knocked);
      knocked = 0;
    }
    return true;
  }
}

registerProcessor('engine-voice', EngineVoice);
