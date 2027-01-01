// Effects load in preflight and play from memory. Songs stream through one media
// element while they play; until a song has buffered, or if none can load, the
// soundtrack is silent. The synthesizer only stands in for missing effects.
import { audioAssets, SAMPLE_GROUPS as SAMPLES, SONGS, songUrl } from './audio-assets.js';
export { preloadAudio } from './audio-assets.js';

const FLIGHT_SONGS = Object.freeze(['flight', 'flight2', 'flight3']);
// Synth layers are short, but a rampage could still stack hundreds of them.
const MAX_SYNTH_VOICES = 64;
// Dense combat cues share one voice budget so announcements always get through.
const COMBAT = new Set(['laser-small', 'laser-retro', 'laser-heavy', 'enemy-shot', 'enemy-shot-heavy', 'explosion', 'explosion-large', 'boom', 'debris', 'impact', 'shield-hit', 'deflect', 'graze']);
const COMBAT_VOICES = 16;
const GROUP_VOICES = { 'laser-small': 5, 'laser-retro': 5, 'laser-heavy': 5, 'enemy-shot': 4, explosion: 4 };
// A quiet procedural bed per environment: filtered noise that swells slowly,
// over an optional low drone. [filter, Hz, Q, gain, swell seconds, drone Hz, drone gain]
const AMBIENCE = [
  ['bandpass', 2400, .8, .035, 7, 0, 0],       // jungle canopy
  ['bandpass', 620, 1.6, .09, 9, 0, 0],        // polar wind
  ['bandpass', 380, 1.1, .085, 11, 0, 0],      // desert wind
  ['lowpass', 900, .3, .07, 6, 0, 0],          // surf
  ['lowpass', 130, .7, .12, 16, 41, .013],      // open space
  ['bandpass', 300, 1.4, .09, 8, 49, .012],     // thin Martian wind
  ['lowpass', 170, .9, .1, 5, 37, .012],        // lava rumble
  ['bandpass', 1500, 2.4, .016, 4, 55, .014],   // city hum
  ['bandpass', 900, 4, .045, 6, 73, .014],     // alien air
  ['lowpass', 110, 1.2, .07, 13, 31, .015],     // void drone
];
// Room tone per environment: [seconds, damping]. Open ground swallows echoes,
// canyons and craters return them, and the void answers slowly and darkly.
const ROOMS = [[.9, .5], [1.3, .2], [1.5, .3], [.8, .4], [.5, .7], [1.9, .45], [1.7, .55], [1.1, .15], [1.8, .35], [2.6, .72]];
// Overdrive slows the soundtrack like a turntable and dulls the hostile world.
const SLOW_MUSIC = .82, SLOW_EFFECTS = .86;
// Decaying stereo noise with a soft onset; damping darkens it like a one-pole filter.
function roomImpulse(context, seconds, damping = 0) {
  const rate = context.sampleRate, length = Math.floor(rate * seconds), onset = rate * .012;
  const buffer = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let last = 0;
    for (let i = 0; i < length; i++) {
      last += (Math.random() * 2 - 1 - last) * (1 - damping);
      data[i] = last * (1 - i / length) ** 2.6 * Math.min(1, i / onset);
    }
  }
  return buffer;
}

export class AudioEngine {
  constructor() {
    this.context = null; this.muted = false; this.active = false; this.transitionGain = 1; this.lastShot = 0; this.slow = false; this.ambience = null; this.gale = null; this.engines = null;
    this.samples = audioAssets.samples; this.sampleVoices = new Set(); this.synthVoices = new Set(); this.lastSample = new Map();
    this.music = null; this.musicSong = null; this.failedSongs = new Set(); this.songTimes = new Map(); this.songKey = 'flight'; this.musicPlaying = false; this.musicToken = 0;
    // A refused play is retried on the next key or tap. Registered first, so
    // flight input handlers cannot stop it from running.
    this.onGesture = () => { if (this.needsGesture()) this.start(); };
    for (const type of ['keydown', 'pointerdown', 'touchend']) globalThis.addEventListener?.(type, this.onGesture, { capture: true, passive: true });
  }
  needsGesture() {
    return Boolean(this.context && !this.muted && (this.context.state === 'suspended' || this.context.state === 'interrupted' || this.musicBlocked));
  }
  start() {
    if (this.muted) return;
    try {
      if (!this.context) {
        this.context = new (window.AudioContext || window.webkitAudioContext)();
        // A gentle limiter keeps mass kills and novas from clipping the mix.
        this.limiter = this.context.createDynamicsCompressor();
        this.limiter.threshold.value = -12; this.limiter.knee.value = 10; this.limiter.ratio.value = 12;
        this.limiter.attack.value = .003; this.limiter.release.value = .2;
        this.master = this.context.createGain(); this.master.gain.value = .34; this.master.connect(this.limiter);
        // Fade after the limiter so its look-ahead/release cannot leak an audio
        // tail into the black frame. User mute remains a separate mix control.
        this.transitionBus = this.context.createGain(); this.transitionBus.gain.value = this.transitionGain;
        this.limiter.connect(this.transitionBus); this.transitionBus.connect(this.context.destination);
        const length = this.context.sampleRate * 2;
        this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
        // Big explosions and novas send to a short procedural room so heavy
        // hits have space; shots and interface cues stay dry and close.
        this.reverbSend = this.context.createGain();
        this.reverbReturn = this.context.createGain(); this.reverbReturn.gain.value = .5;
        this.reverbReturn.connect(this.master);
        this.reverbImpulse = roomImpulse(this.context, 1.6);
        this.connectReverb();
      }
      if (this.context.state === 'suspended' || this.context.state === 'interrupted') this.context.resume().catch(() => {});
      this.prepareMusic();
      // A song that failed earlier, perhaps on a dropped connection, gets another chance.
      this.musicBlocked = false; this.failedSongs.clear();
      // Safari authorizes a media element by gesture; playing it inside this one
      // keeps it authorized for every later song. Outside flight it pauses at once.
      this.playMusic();
    } catch { /* Audio is optional; gameplay continues on restricted browsers. */ }
  }
  mute(value) {
    this.muted = value;
    if (this.master) this.master.gain.setTargetAtTime(value ? 0 : .34, this.context.currentTime, .04);
    if (value) { this.stopMusic(); this.stopVoices(); this.stopAmbience(); this.playGale(0); this.playEngines(0); }
  }
  setTransitionGain(value) {
    if (!Number.isFinite(value)) return;
    value = Math.max(0, Math.min(1, value));
    if (value === this.transitionGain) return;
    this.transitionGain = value;
    if (!this.transitionBus) return;
    const gain = this.transitionBus.gain, now = this.context.currentTime;
    if (value === 0) {
      // The preceding visual fade frames have already brought the signal down;
      // unlike an exponential tail, this endpoint guarantees complete silence.
      gain.cancelScheduledValues(now); gain.setValueAtTime(0, now);
    } else {
      if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
      else { const current = gain.value; gain.cancelScheduledValues(now); gain.setValueAtTime(current, now); }
      gain.linearRampToValueAtTime(value, now + .012);
    }
  }
  pause() { this.active = false; this.danger = -1; this.stopMusic(); this.stopVoices(); this.stopAmbience(); this.playGale(0); this.playEngines(0); }
  playAmbience(environment) {
    if (this.ambience?.environment === environment) return;
    this.stopAmbience(1.5);
    if (this.room !== environment) { this.room = environment; this.reverbImpulse = roomImpulse(this.context, ...ROOMS[environment]); this.connectReverb(); }
    const [type, frequency, Q, volume, swell, drone, droneVolume] = AMBIENCE[environment], c = this.context, t = c.currentTime;
    const bus = c.createGain(), filter = c.createBiquadFilter(), noise = c.createBufferSource(), level = c.createGain(), lfo = c.createOscillator(), depth = c.createGain(), sweep = c.createGain();
    const sources = [noise, lfo], nodes = [bus, filter, level, depth, sweep];
    noise.buffer = this.noise; noise.loop = true; noise.playbackRate.value = .7;
    filter.type = type; filter.frequency.value = frequency; filter.Q.value = Q;
    level.gain.value = volume; lfo.frequency.value = 1 / swell; depth.gain.value = volume * .45; sweep.gain.value = frequency * .3;
    lfo.connect(depth); depth.connect(level.gain); lfo.connect(sweep); sweep.connect(filter.frequency);
    noise.connect(filter); filter.connect(level); level.connect(bus);
    // Two detuned voices beat slowly against each other.
    if (drone) for (const detune of [-5, 6]) {
      const osc = c.createOscillator(), gain = c.createGain();
      osc.type = 'triangle'; osc.frequency.value = drone; osc.detune.value = detune; gain.gain.value = droneVolume;
      osc.connect(gain); gain.connect(bus); sources.push(osc); nodes.push(gain);
    }
    bus.gain.setValueAtTime(0, t); bus.gain.linearRampToValueAtTime(1, t + 2); bus.connect(this.master);
    const ambience = { environment, bus, sources, nodes, disconnected: false };
    noise.onended = () => {
      if (ambience.disconnected) return;
      ambience.disconnected = true;
      for (let i = 0; i < sources.length; i++) sources[i].disconnect();
      for (let i = 0; i < nodes.length; i++) nodes[i].disconnect();
    };
    for (const source of sources) source.start(t);
    this.ambience = ambience;
  }
  // A gale howls through a filter that rises with its force.
  playGale(force) {
    if (force <= 0) {
      if (this.gale) {
        const { noise, filter, gain } = this.gale;
        this.gale = null;
        try { noise.stop(); } catch { noise.disconnect(); filter.disconnect(); gain.disconnect(); }
      }
      return;
    }
    const c = this.context, t = c.currentTime;
    if (!this.gale) {
      const noise = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
      noise.buffer = this.noise; noise.loop = true; filter.type = 'bandpass'; filter.Q.value = 1.8; gain.gain.value = 0;
      noise.connect(filter); filter.connect(gain); gain.connect(this.master); noise.start(t);
      noise.onended = () => { noise.disconnect(); filter.disconnect(); gain.disconnect(); };
      this.gale = { noise, filter, gain };
    }
    this.gale.filter.frequency.setTargetAtTime(280 + force * 520 + Math.sin(t * 1.3) * 130, t, .2);
    this.gale.gain.gain.setTargetAtTime(force * .2, t, .2);
  }
  // A dreadnought is heard before it is seen: slow engines that swell as it nears.
  playEngines(near) {
    if (near <= 0) {
      if (this.engines) {
        const { voices, filter, gain } = this.engines;
        this.engines = null;
        for (let i = 0; i < voices.length; i++) {
          try { voices[i].stop(); }
          catch {
            voices[i].disconnect();
            if (i === 0) { filter?.disconnect(); gain?.disconnect(); }
          }
        }
      }
      return;
    }
    const c = this.context, t = c.currentTime;
    if (!this.engines) {
      const filter = c.createBiquadFilter(), gain = c.createGain(); filter.type = 'lowpass'; filter.frequency.value = 170; gain.gain.value = 0;
      const voices = [31, 31.7, 62.4, 93.5].map(frequency => { const voice = c.createOscillator(); voice.type = 'sawtooth'; voice.frequency.value = frequency; voice.connect(filter); voice.start(t); return voice; });
      filter.connect(gain); gain.connect(this.master);
      voices[0].onended = () => { for (const node of [...voices, filter, gain]) node.disconnect(); };
      this.engines = { voices, filter, gain };
    }
    this.engines.gain.gain.setTargetAtTime(near * .11, t, .35);
  }
  stopAmbience(fade = 0) {
    if (!this.ambience) return;
    const ambience = this.ambience, { bus, sources, nodes } = ambience, t = this.context.currentTime;
    this.ambience = null;
    if (fade) { bus.gain.cancelScheduledValues(t); bus.gain.setTargetAtTime(0, t, fade / 4); }
    let failed = false;
    for (let i = 0; i < sources.length; i++) {
      try { sources[i].stop(t + fade); }
      catch { failed = true; }
    }
    if (failed && !ambience.disconnected) {
      ambience.disconnected = true;
      for (let i = 0; i < sources.length; i++) sources[i].disconnect();
      for (let i = 0; i < nodes.length; i++) nodes[i].disconnect();
    }
  }
  stopVoices() {
    for (const voice of [...this.sampleVoices, ...this.synthVoices]) {
      try { voice.source.stop(); } catch { /* Already ended. */ }
    }
    this.sampleVoices.clear(); this.synthVoices.clear();
    // A convolver keeps ringing after its sources stop; replace it so pause
    // and mute are silent at once.
    if (this.reverb) this.connectReverb();
  }
  connectReverb() {
    this.reverb?.disconnect(); this.reverbSend.disconnect();
    this.reverb = this.context.createConvolver(); this.reverb.buffer = this.reverbImpulse;
    this.reverbSend.connect(this.reverb); this.reverb.connect(this.reverbReturn);
  }
  // Every voice gets its own panner, so positional cues follow the action
  // across the arena. Returned nodes are disconnected when the voice ends.
  route(source, nodes, pan = 0, reverb = 0) {
    let destination = this.master;
    if (pan && this.context.createStereoPanner) {
      const panner = this.context.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(this.master); nodes.push(panner); destination = panner;
    }
    source.connect(destination);
    if (reverb > 0 && this.reverbSend) {
      const send = this.context.createGain(); send.gain.value = reverb;
      source.connect(send); send.connect(this.reverbSend); nodes.push(send);
    }
  }
  trackSynth(source, nodes) {
    const voice = { source }; this.synthVoices.add(voice);
    source.onended = () => { this.synthVoices.delete(voice); source.disconnect(); nodes.forEach(node => node.disconnect()); };
  }
  // Returns false only when the group has no decoded file, so callers can fall
  // back to the synthesizer; a cue dropped by a voice limit still counts.
  sample(group, volume, rate = 1, maxDuration = 2, pan = 0, reverb = 0, when = null, loop = false) {
    const list = SAMPLES[group];
    if (!list) return false;
    const last = this.lastSample.get(group);
    let total = 0, choices = 0;
    for (let i = 0; i < list.length; i++) if (this.samples.has(list[i])) { total++; if (list[i] !== last) choices++; }
    if (!total) return false;
    const combat = COMBAT.has(group);
    let busy = 0, same = 0;
    for (const voice of this.sampleVoices) { if (voice.combat) busy++; if (voice.group === group) same++; }
    if ((combat && busy >= COMBAT_VOICES) || same >= (GROUP_VOICES[group] || 3)) return true;
    let pick = Math.floor(Math.random() * (choices || total)), key = list[0];
    for (let i = 0; i < list.length; i++) {
      const candidate = list[i];
      if (!this.samples.has(candidate) || (choices && candidate === last)) continue;
      if (pick-- === 0) { key = candidate; break; }
    }
    this.lastSample.set(group, key);
    const source = this.context.createBufferSource(), gain = this.context.createGain(), t = when ?? this.context.currentTime;
    // Combat sounds vary a little in pitch; melodic cues stay in tune.
    source.buffer = this.samples.get(key); source.playbackRate.value = rate * (combat && this.slow ? SLOW_EFFECTS : 1) * (combat ? .96 + Math.random() * .08 : .995 + Math.random() * .01);
    source.loop = loop;
    const duration = loop ? maxDuration : Math.min(maxDuration, source.buffer.duration / source.playbackRate.value);
    const attack = Math.min(.004, duration * .25), hold = Math.max(attack + .001, duration - Math.min(.04, duration * .35));
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(volume, t + attack);
    gain.gain.setValueAtTime(volume, t + hold); gain.gain.linearRampToValueAtTime(0, t + duration);
    const nodes = [gain];
    source.connect(gain); this.route(gain, nodes, pan, reverb);
    const voice = { source, group, combat }; this.sampleVoices.add(voice);
    source.onended = () => { this.sampleVoices.delete(voice); source.disconnect(); nodes.forEach(node => node.disconnect()); };
    source.start(t); source.stop(t + duration + .005);
    return true;
  }
  prepareMusic() {
    if (this.music || this.musicGraphFailed || !this.context) return;
    try {
      this.musicGain = this.context.createGain(); this.musicGain.gain.value = 0;
      // The soundtrack itself is untouched; a transparent low-pass muffles it
      // only at critical hull, and a duck makes room for the heaviest blasts.
      this.musicFilter = this.context.createBiquadFilter(); this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 20000; this.musicFilter.Q.value = .5;
      this.musicDuck = this.context.createGain();
      this.musicGain.connect(this.musicFilter); this.musicFilter.connect(this.musicDuck); this.musicDuck.connect(this.master);
      const player = new Audio();
      player.preload = 'auto'; player.loop = true; player.preservesPitch = false;
      this.musicSource = this.context.createMediaElementSource(player); this.musicSource.connect(this.musicGain);
      player.addEventListener('playing', () => {
        if (!this.active || this.muted) this.stopMusic();
        else { this.musicPlaying = true; this.musicBlocked = false; }
      });
      // Buffering mid-song pauses the music until more of the stream arrives.
      player.addEventListener('waiting', () => { this.musicPlaying = false; });
      player.addEventListener('error', () => {
        // Replacing the stream aborts the old one; only a real failure skips the song.
        if (!player.error || player.error.code === 1) return;
        if (this.musicSong) this.failedSongs.add(this.musicSong);
        this.stopMusic(); this.musicSong = null;
      });
      this.music = player;
    } catch { this.musicGraphFailed = true; this.music = null; }
  }
  playMusic() {
    if (!this.music || this.muted || this.musicBlocked || this.failedSongs.has(this.songKey) || this.musicPending || !this.music.paused) return;
    // A new song replaces the stream; the same song resumes where it paused.
    if (this.musicSong !== this.songKey) {
      const song = this.songKey, from = this.songTimes.get(song), player = this.music;
      if (from) player.addEventListener('loadedmetadata', () => { if (this.musicSong === song) player.currentTime = from; }, { once: true });
      this.musicSong = this.songKey; player.src = songUrl(this.songKey); player.playbackRate = this.slow ? SLOW_MUSIC : 1;
    }
    const token = ++this.musicToken, key = this.songKey;
    this.musicPending = true;
    const failed = error => {
      if (token !== this.musicToken || error?.name === 'AbortError') return;
      // A refused gesture retries on the next one; an unplayable song is skipped.
      if (error?.name === 'NotAllowedError') this.musicBlocked = true;
      else this.failedSongs.add(key);
      this.musicPlaying = false;
    };
    try {
      Promise.resolve(this.music.play()).catch(failed).finally(() => { if (token === this.musicToken) this.musicPending = false; });
    } catch (error) { failed(error); this.musicPending = false; }
  }
  stopMusic() {
    this.musicToken++; this.musicPending = false; this.musicPlaying = false;
    this.music?.pause();
    if (this.musicGain) this.musicGain.gain.setValueAtTime(0, this.context.currentTime);
    if (this.musicDuck) { this.musicDuck.gain.cancelScheduledValues(this.context.currentTime); this.musicDuck.gain.setValueAtTime(1, this.context.currentTime); }
    this.musicTarget = 0;
  }
  duck(depth, recover = .6) {
    if (!this.musicDuck || !this.musicPlaying) return;
    const gain = this.musicDuck.gain, now = this.context.currentTime;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else { const current = gain.value; gain.cancelScheduledValues(now); gain.setValueAtTime(current, now); }
    gain.linearRampToValueAtTime(Math.min(gain.value, 1 - depth), now + .03);
    gain.setTargetAtTime(1, now + .14, recover / 3);
  }
  // Critical hull muffles the soundtrack and sounds a soft two-tone alarm.
  updateDanger(danger) {
    const now = this.context.currentTime;
    if (this.musicFilter && (danger !== this.danger || this.slow !== this.filteredSlow)) {
      this.musicFilter.frequency.setTargetAtTime(danger > 0 ? 3200 - danger * 1800 : this.slow ? 2400 : 20000, now, .15);
      this.filteredSlow = this.slow;
    }
    this.danger = danger;
    if (danger <= 0) { this.nextAlarm = 0; return; }
    if (now < (this.nextAlarm || 0)) return;
    this.nextAlarm = now + 1.5 - danger * .6;
    if (this.sample('hull-alarm', .17, 1, .2)) this.sample('hull-alarm', .17, .75, .2, 0, 0, now + .12);
    else { this.tone(880, 870, .09, .04, 'square', now); this.tone(660, 655, .11, .04, 'square', now + .12); }
  }
  updateMusic(playing, mood, level = 0) {
    if (!this.music) return;
    if (!playing || this.muted) { if (!this.music.paused || this.musicPending) this.stopMusic(); return; }
    // Absolute sector order rotates the three flight tracks across every cycle.
    const sector = Number.isSafeInteger(level) && level >= 0 ? level : 0;
    const flight = FLIGHT_SONGS[sector % FLIGHT_SONGS.length];
    // A song that cannot be played is skipped; another track stands in.
    const key = [mood === 'boss' || mood === 'challenge' ? mood : flight, flight, ...FLIGHT_SONGS, 'boss', 'challenge'].find(song => !this.failedSongs.has(song));
    if (!key) return;
    if (key !== this.songKey) {
      // After a guardian or a rival, the flight song goes on from where it was.
      if (this.musicSong === flight) this.songTimes.set(flight, this.music.currentTime);
      this.stopMusic(); this.songKey = key;
    }
    this.playMusic();
    // One automation event per change, not one per rendered frame.
    const target = SONGS[key].gain;
    if (this.musicTarget !== target) { this.musicTarget = target; this.musicGain.gain.setTargetAtTime(target, this.context.currentTime, .12); }
  }
  tone(frequency, end, duration, volume, type = 'sine', when = null, pan = 0, reverb = 0) {
    if (!this.context || this.muted || this.synthVoices.size >= MAX_SYNTH_VOICES) return;
    const t = when ?? this.context.currentTime, osc = this.context.createOscillator(), gain = this.context.createGain(), nodes = [gain];
    osc.type = type; osc.frequency.setValueAtTime(frequency, t); osc.frequency.exponentialRampToValueAtTime(Math.max(15, end), t + duration);
    gain.gain.setValueAtTime(.001, t); gain.gain.exponentialRampToValueAtTime(volume, t + .008); gain.gain.exponentialRampToValueAtTime(.001, t + duration);
    osc.connect(gain); this.route(gain, nodes, pan, reverb);
    this.trackSynth(osc, nodes);
    osc.start(t); osc.stop(t + duration + .02);
  }
  burst(duration, volume, cutoff = 600, when = null, pan = 0, reverb = 0) {
    if (!this.context || this.muted || this.synthVoices.size >= MAX_SYNTH_VOICES) return;
    const t = when ?? this.context.currentTime, noise = this.context.createBufferSource(), gain = this.context.createGain(), filter = this.context.createBiquadFilter(), nodes = [filter, gain];
    noise.buffer = this.noise; filter.type = 'lowpass'; filter.frequency.setValueAtTime(cutoff, t); filter.frequency.exponentialRampToValueAtTime(80, t + duration);
    gain.gain.setValueAtTime(volume, t); gain.gain.exponentialRampToValueAtTime(.001, t + duration);
    noise.connect(filter); filter.connect(gain); this.route(gain, nodes, pan, reverb);
    this.trackSynth(noise, nodes);
    noise.start(t); noise.stop(t + duration);
  }
  // The beam's pulses arrive ten times a second; each one keeps a single voice
  // sounding a little longer instead of starting another.
  holdBeam(pan) {
    const t = this.context.currentTime;
    if (!this.beamVoice) {
      const c = this.context, gain = c.createGain(), filter = c.createBiquadFilter(), hiss = c.createBufferSource(), air = c.createGain(), sources = [hiss];
      filter.type = 'lowpass'; filter.frequency.setValueAtTime(400, t); filter.frequency.exponentialRampToValueAtTime(2600, t + .18); filter.Q.value = 4;
      hiss.buffer = this.noise; hiss.loop = true; air.gain.value = .25; hiss.connect(air); air.connect(filter);
      for (const [frequency, detune] of [[82, -7], [82, 8], [164, 3], [41, 0]]) {
        const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = frequency; osc.detune.value = detune; osc.connect(filter); sources.push(osc);
      }
      filter.connect(gain); gain.gain.setValueAtTime(0, t);
      const nodes = [gain, filter, air]; this.route(gain, nodes, pan);
      for (const source of sources) { this.trackSynth(source, []); source.start(t); }
      const ended = hiss.onended;
      const beam = { gain, sources, nodes, ended, cleaned: false };
      const cleanup = () => {
        if (beam.cleaned) return;
        beam.cleaned = true;
        ended();
        for (let i = 1; i < sources.length; i++) sources[i].onended?.();
        for (let i = 0; i < nodes.length; i++) nodes[i].disconnect();
        if (this.beamVoice === beam) this.beamVoice = null;
      };
      beam.cleanup = cleanup;
      hiss.onended = cleanup;
      this.beamVoice = beam;
    }
    const beam = this.beamVoice, { gain, sources } = beam;
    gain.gain.cancelScheduledValues(t); gain.gain.setTargetAtTime(.075, t, .025); gain.gain.setTargetAtTime(0, t + .15, .05);
    let failed = false;
    for (let i = 0; i < sources.length; i++) {
      try { sources[i].stop(t + .5); } catch { failed = true; }
    }
    if (failed) beam.cleanup();
  }
  // Every cue plays a CC0 recording; its original synth layer only stands in
  // when that file could not be loaded.
  effect(type, size = 20, variant = '', pan = 0) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const t = this.context.currentTime;
    if (type === 'shot' && variant === 'beam') { this.holdBeam(pan); return; }
    if (type === 'shot' && variant === 'gravity') {
      this.tone(190, 34, .7, .2, 'sine', null, pan, .25);
      this.sample('tractor-charge', .16, 1.7, .6, pan, .2);
      return;
    }
    if (type === 'collapse') {
      if (!this.sample('explosion-large', .5, .72, 1.5, pan, .6)) this.burst(.9, .32, 1500, null, pan, .6);
      this.tone(130, 24, .9, .24, 'sine', null, pan, .4);
      this.duck(.3, .6);
    }
    if (type === 'shot') {
      if (t - this.lastShot < .045) return;
      this.lastShot = t;
      const group = variant === 'lance' || variant === 'plasma' ? 'laser-heavy' : variant === 'scatter' || variant === 'arc' ? 'laser-retro' : 'laser-small';
      const rate = { pulse: 1.12, scatter: .85, lance: 1.22, seeker: 1.32, plasma: .74, arc: 1.4 }[variant] || 1;
      const boost = 1 + Math.min(4, Math.max(0, size)) * .035;
      const baseVol = (group === 'laser-heavy' ? .2 : group === 'laser-retro' ? .19 : .1) * boost;
      if (this.sample(group, baseVol, rate, group === 'laser-heavy' ? .45 : .24, pan, variant === 'lance' ? .08 : 0)) {
        if (variant === 'plasma') this.sample('boom', .11, 1.45, .22, pan);
        return;
      }
      const pitch = { pulse: 1150, scatter: 760, lance: 410, seeker: 930, plasma: 260, arc: 1380 }[variant] || 1150;
      this.tone(pitch, Math.max(80, pitch * .2), variant === 'lance' ? .17 : .085, variant === 'plasma' ? .1 : .065, variant === 'arc' ? 'square' : 'triangle', null, pan);
    }
    if (type === 'spark') {
      if (t - (this.lastSpark || 0) < .065) return;
      this.lastSpark = t;
      if (!this.sample('impact', .05, 1.45, .12, pan)) this.burst(.035, .022, 3600, null, pan);
    }
    if (type === 'blast') {
      if (t - (this.lastBlast || 0) < .045) return;
      this.lastBlast = t;
      const played = this.sample('explosion', Math.min(.42, .16 + size / 240), Math.max(.85, 1.25 - size / 220), .65, pan, .1);
      if (!played) { this.burst(.16 + size / 300, Math.min(.22, .06 + size / 350), 1600, null, pan, .1); this.tone(95, 30, .2, .12, 'sine', null, pan); }
      else if (size >= 36) this.sample('boom', Math.min(.32, .1 + size / 300), 1.15, .5, pan * .5);
    }
    if (type === 'volley') {
      // Hostile fire is a quiet, throttled cue beneath the pilot's own guns;
      // small hulls snap high, capital ships cough low.
      if (t - (this.lastVolley || 0) < .07) return;
      this.lastVolley = t;
      const heavy = variant === 'boss' || size >= 40, pitch = heavy ? 300 : 1000 - Math.min(560, size * 14);
      if (this.sample(heavy ? 'enemy-shot-heavy' : 'enemy-shot', heavy ? .085 : .045, heavy ? .8 : 1.15 - Math.min(.35, size / 80), .3, pan)) return;
      this.tone(pitch, pitch * .45, heavy ? .16 : .07, heavy ? .045 : .028, heavy ? 'sawtooth' : 'triangle', null, pan);
    }
    if (type === 'explosion') {
      // Simultaneous kills share one voice slot per 35 ms instead of stacking.
      if (t - (this.lastExplosion || 0) < .035 && size < 60) return;
      this.lastExplosion = t;
      const big = size >= 45, reverb = big ? Math.min(.6, size / 160) : size >= 28 ? .12 : 0;
      const played = big
        ? this.sample('explosion-large', Math.min(.7, .3 + size / 300), Math.max(.78, 1.08 - size / 500), 1.6, pan, reverb)
        : this.sample('explosion', Math.min(.6, .25 + size / 170), Math.max(.8, 1.15 - size / 300), 1, pan, reverb);
      if (!played) { this.burst(Math.min(1.3, .18 + size / 130), Math.min(.5, .09 + size / 220), 1400, null, pan, reverb); this.tone(90, 22, .25 + size / 220, .2, 'sine', null, pan); }
      // Heavier hulls add a sub-bass thump and a short debris crackle.
      if (size >= 28) {
        if (!this.sample('boom', Math.min(.6, .16 + size / 180), Math.max(.7, 1.1 - size / 400), 1.5, pan * .5)) this.tone(72, 26, .3 + size / 300, Math.min(.3, .06 + size / 260), 'sine', null, pan * .5);
        if (!this.sample('debris', Math.min(.16, .04 + size / 900), 1, .5 + size / 400, pan, reverb * .5, t + .05)) this.burst(.18 + size / 500, Math.min(.07, .02 + size / 1500), 2600, t + .05, pan, reverb * .5);
      }
      if (big) this.duck(Math.min(.5, size / 200), .7);
    }
    if (type === 'hit') {
      if (variant === 'shield') {
        // A round spent on the shield: a bright, glassy deflection.
        if (!this.sample('shield-hit', .34, 1.1, .25, pan)) { this.burst(.08, .1, 6400, null, pan); this.tone(1900, 880, .16, .07, 'sine', null, pan); }
      } else {
        // Hull damage is heavier and lower, so it reads as real harm.
        if (!this.sample('impact', .6, .9, .45, pan)) { this.burst(.13, .18, 3200, null, pan); this.tone(420, 100, .2, .14, 'sawtooth', null, pan); }
        if (!this.sample('boom', .28, 1.25, .35, pan)) this.tone(120, 42, .22, .2, 'sine', null, pan);
        if (variant === 'kinetic' && !this.sample('deflect', .16, .75, .25, pan)) this.burst(.09, .09, 1800, null, pan);
      }
    }
    if (type === 'shield-break') {
      // The collapsing shield shatters, then its pulse thumps outward.
      if (!this.sample('shield-break', .5, .9, .5, pan, .3)) { this.tone(1500, 160, .42, .09, 'sawtooth', null, pan); this.burst(.3, .12, 7000, null, pan, .3); }
      if (!this.sample('boom', .4, 1, 1, pan, .2, t + .02)) this.tone(95, 40, .35, .22, 'sine', t + .02, pan);
      this.duck(.3, .5);
    }
    if (type === 'shield-online' && !this.sample('shield-up', .3, 1, .8, pan)) [523, 784, 1046].forEach((f, i) => this.tone(f, f * 1.01, .14, .05, 'triangle', t + i * .06, pan));
    if (type === 'barrier-break') {
      if (!this.sample('glass-break', .42, 1, .45, pan, .2)) { this.tone(2200, 300, .3, .06, 'square', null, pan); this.burst(.22, .1, 8000, null, pan, .2); }
      this.sample('deflect', .18, .7, .3, pan);
    }
    if (type === 'blocked') {
      // Barrier and sealed-armor hits tell the pilot whether the gun is working.
      if (t - (this.lastBlock || 0) < .06) return;
      this.lastBlock = t;
      const rate = variant === 'strong' ? 1.5 : variant === 'resist' ? .7 : variant === 'drone' ? 1.3 : 1.1;
      if (this.sample('deflect', variant === 'resist' ? .07 : .05, rate, .25, pan)) return;
      if (variant === 'strong') this.tone(2600, 1900, .06, .035, 'sine', null, pan);
      else if (variant === 'resist') this.tone(540, 380, .07, .045, 'triangle', null, pan);
      else this.tone(1500, 1100, .05, .028, variant === 'drone' ? 'triangle' : 'sine', null, pan);
    }
    if (type === 'pickup' || type === 'upgrade') {
      if (this.sample(type === 'upgrade' ? 'purchase' : 'pickup', type === 'upgrade' ? .24 : .38, 1, .6, pan)) return;
      [440, 660, 880].forEach((f, i) => this.tone(f, f * 1.002, .18, .12, 'sine', t + i * .07, pan));
    }
    // A two-tone klaxon announces the guardian.
    if (type === 'boss' && !this.sample('alarm', .3, 1, 1.5)) { for (let i = 0; i < 4; i++) this.tone(i % 2 ? 165 : 196, i % 2 ? 150 : 180, .28, .16, 'sawtooth', t + i * .3); }
    if (type === 'weapon' && !this.sample('weapon', .32, 1, .4)) this.tone(520, 860, .12, .07, 'triangle');
    if (type === 'combo') {
      // Bigger chains climb in pitch.
      const notes = variant === 'Rampage' ? [220, 330, 495, 660] : variant === 'Multi kill' ? [330, 495, 660] : [440, 660];
      if (!this.sample('combo', .3, notes.length === 4 ? 1.335 : notes.length === 3 ? 1.19 : 1, .4, pan * .5)) notes.forEach((f, i) => this.tone(f, f * 1.04, .15, .13, 'square', t + i * .055, pan * .5));
    }
    if (type === 'boss-open' && !this.sample('boss-open', .32, 1, .6)) this.tone(880, 1320, .28, .12, 'sine');
    if (type === 'boss-close' && !this.sample('boss-close', .22, 1, .6, pan)) this.tone(660, 330, .22, .09, 'triangle', null, pan);
    if (type === 'weak-hit') {
      if (t - (this.lastWeakHit || 0) < .05) return;
      this.lastWeakHit = t;
      if (this.sample('impact', .24, 1.35, .22, pan, .08)) { this.sample('deflect', .14, 1.65, .18, pan); return; }
      this.tone(1320, 1760, .09, .08, 'triangle', null, pan); this.burst(.06, .07, 4800, null, pan);
    }
    if (type === 'phase' || type === 'core') {
      if (!this.sample('explosion-large', .55, .88, 1.2, 0, .35)) this.burst(.8, .28, 2200, null, 0, .35);
      if (!this.sample('alert', .34, 1.08, .9)) [220, 294, 392].forEach((f, i) => this.tone(f, f * 1.15, .24, .12, 'sawtooth', t + i * .12));
      this.duck(.35, .65);
    }
    if (type === 'captive-lost' && !this.sample('power-down', .28, .72, .65, pan)) [440, 370, 294].forEach((f, i) => this.tone(f, f * .92, .2, .09, 'triangle', t + i * .12, pan));
    if (type === 'weak-break') {
      if (!this.sample('weak-break', .5, 1, .6, pan, .2)) { this.burst(.16, .12, 4200, null, pan); this.tone(260, 920, .3, .16, 'sawtooth', null, pan); }
      this.sample('explosion', .3, 1.2, .8, pan, .2);
    }
    if (type === 'dive') {
      // The unmistakable falling whistle of a diving attacker.
      if (t - (this.lastDive || 0) < .12) return;
      this.lastDive = t;
      if (!this.sample('dive', .12, 1, .5, pan)) this.tone(1500, 420, .5, .045, 'sine', null, pan);
    }
    if (type === 'power' && !this.sample('power-up', .36, 1, .8, pan)) [392, 523, 659, 784, 1046].forEach((f, i) => this.tone(f, f * 1.01, .14, .11, 'square', t + i * .05, pan));
    if (type === 'drone' && !this.sample('drone', .36, 1, .5, pan)) [523, 784, 1046, 1568].forEach((f, i) => this.tone(f, f, .2, .1, 'triangle', t + i * .07, pan));
    if (type === 'nova') {
      if (!this.sample('explosion-large', .75, .78, 1.6, 0, .6)) this.burst(1.3, .5, 2600, null, 0, .6);
      if (!this.sample('boom', .7, .85, 1.5, 0, .3)) { this.tone(160, 28, 1.1, .34, 'sine'); this.tone(900, 60, .8, .08, 'sawtooth'); }
      this.duck(.45, 1);
    }
    if (type === 'extra-life' && !this.sample('extra-life', .38, 1, 1.1)) [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, f, .16, .12, 'square', t + i * .09));
    // Gates climb a pentatonic scale, so a clean course plays a rising tune.
    if (type === 'gate') { const pitch = 392 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16, 19][Math.min(9, size) - 1] / 12); this.tone(pitch, pitch, .3, .1, 'triangle', null, pan, .4); this.tone(pitch * 2, pitch * 2, .18, .04, 'sine', t + .05, pan, .4); }
    if (type === 'escort-saved' && !this.sample('extra-life', .3, .9, 1.1)) [523, 659, 784].forEach((f, i) => this.tone(f, f, .16, .1, 'square', t + i * .09));
    if (type === 'squadron' && !this.sample('bonus', .32, 1, .5, pan)) { [659, 830, 988].forEach(f => this.tone(f, f * 1.02, .32, .07, 'triangle', null, pan)); this.tone(1318, 1320, .22, .05, 'sine', t + .08, pan); }
    if (type === 'tractor-charge' && !this.sample('tractor-charge', .22, 1, 1.1, pan)) this.tone(180, 520, .6, .07, 'sawtooth', null, pan);
    if (type === 'tractor' && !this.sample('tractor', .16, 1, 2.5, pan, 0, null, true)) this.warble(2.5, .07);
    if (type === 'captured' && !this.sample('power-down', .32, .8, .6, pan)) [620, 520, 410, 330].forEach((f, i) => this.tone(f, f * .96, .18, .1, 'square', t + i * .11, pan));
    if (type === 'rescue' && !this.sample('rescue', .34, 1, .6, pan)) [440, 554, 659, 880, 1108].forEach((f, i) => this.tone(f, f, .16, .11, 'triangle', t + i * .06, pan));
    if (type === 'respawn') {
      if (!this.sample('respawn', .32, 1, .5)) { this.tone(220, 880, .55, .09, 'triangle'); this.burst(.3, .05, 5200); }
      this.sample('shield-up', .16, 1.2, .8);
    }
    if (type === 'beam-charge' && !this.sample('beam-charge', .22, 1, .9, pan)) this.tone(300, 1200, .7, .04, 'sine', null, pan);
    if ((type === 'beam' || type === 'wire') && !this.sample('beam', .36, 1, .9, pan, .25)) { this.burst(.35, .16, 6000, null, pan, .25); this.tone(1100, 180, .35, .09, 'sawtooth', null, pan); }
    if (type === 'power-lost' && !this.sample('power-down', .3, 1, .5, pan)) this.tone(700, 220, .3, .09, 'square', null, pan);
    if ((type === 'midboss' || type === 'captor') && !this.sample('alert', .26, 1, .8)) [0, .22].forEach(offset => this.tone(240, 190, .2, .14, 'sawtooth', t + offset));
    if (type === 'wave' && size > 1 && !this.sample('notify', .1, 1, .4)) [587, 880].forEach((f, i) => this.tone(f, f, .16, .06, 'triangle', t + i * .09));
    if (type === 'challenge' && !this.sample('challenge', .3, 1, 1.1)) [523, 659, 784, 1046].forEach((f, i) => this.tone(f, f, .22, .1, 'triangle', t + i * .12));
    if (type === 'encounter') {
      // Opportunities chime upward; hazards and hunters warn with a low pulse.
      const calm = variant === 'convoy' || variant === 'bonusFlight';
      if (!(calm ? this.sample('notify', .12, 1.12, .4) : this.sample('alert', .2, .9, .8))) {
        (calm ? [659, 988, 1318] : [330, 262, 330]).forEach((f, i) => this.tone(f, f, calm ? .18 : .22, calm ? .08 : .11, calm ? 'triangle' : 'sawtooth', t + i * .11));
      }
    }
    if (type === 'objective' && !this.sample('objective', .22, 1, .6)) [659, 880, 1175, 1568].forEach((f, i) => this.tone(f, f, .2, .09, 'triangle', t + i * .08));
    if (type === 'checkpoint' && !this.sample('checkpoint', .14, 1, .6)) [523, 784].forEach((f, i) => this.tone(f, f * 1.005, .26, .07, 'sine', t + i * .14));
    if (type === 'dash' || type === 'rival-dash') {
      if (!this.sample('respawn', .2, 1.9, .28, pan)) this.burst(.16, .07, 5200, null, pan);
      this.sample('dive', .07, 1.8, .2, pan);
    }
    if (type === 'absorb' || type === 'swallow') {
      // Each swallowed round climbs a step, like a run of grazes.
      this.absorbStep = t - (this.lastAbsorb || 0) < .5 ? Math.min(12, (this.absorbStep || 0) + 1) : 0;
      this.lastAbsorb = t;
      const pitch = 520 * 2 ** (this.absorbStep / 12);
      if (type === 'swallow') this.tone(pitch * .5, pitch * .2, .14, .05, 'sine', null, pan, .2);
      else this.tone(pitch, pitch * 1.5, .1, .06, 'triangle', null, pan);
    }
    if (type === 'overdrive-ready' && !this.sample('power-up', .24, 1.25, .6)) this.tone(660, 1320, .3, .08, 'triangle');
    if (type === 'overdrive') {
      if (!this.sample('power-up', .4, .8, 1)) this.tone(220, 880, .5, .12, 'sawtooth');
      this.sample('boom', .4, .8, 1.2, 0, .4);
      this.duck(.4, .8);
    }
    if (type === 'overdrive-end' && !this.sample('power-down', .22, .9, .6)) this.tone(660, 220, .4, .07, 'triangle');
    if (type === 'critical') {
      if (t - (this.lastCritical || 0) < .07) return;
      this.lastCritical = t;
      if (!this.sample('weak-break', .16, 1.5, .2, pan)) this.tone(1500, 2400, .06, .05, 'square', null, pan);
    }
    if (type === 'reserve' && !this.sample('respawn', .4, .8, .8, 0, .3)) this.tone(180, 720, .6, .12, 'triangle');
    if (type === 'signature-warning') {
      if (!this.sample('alert', .24, .8, .9, pan)) this.tone(160, 320, .8, .09, 'sawtooth', null, pan);
      this.sample('tractor-charge', .12, 1.1, 1, pan);
    }
    if (type === 'strike-warning' && !this.sample('beam-charge', .1, .7, 1.2, pan)) this.tone(140, 420, 1, .05, 'sine', null, pan);
    if (type === 'strike') {
      if (variant === 'lightning') {
        // A crack, then thunder rolling away.
        if (!this.sample('beam', .3, 1.3, .5, pan, .3)) this.burst(.12, .25, 9000, null, pan, .3);
        this.burst(1.6, .2, 420, t + .06, pan, .5);
      } else if (variant === 'eruption') {
        if (!this.sample('explosion-large', .4, .95, 1.3, pan, .3)) this.burst(.7, .3, 1200, null, pan, .3);
      } else {
        this.tone(520, 48, .6, .16, 'sine', null, pan, .4);
        this.sample('power-down', .2, .7, .7, pan, .3);
      }
    }
    if (type === 'graze') {
      // A faint high tick; grazes in quick succession climb in pitch.
      if (t - (this.lastGraze || 0) < .05) return;
      this.grazeStep = t - (this.lastGraze || 0) < .4 ? Math.min(6, (this.grazeStep || 0) + 1) : 0;
      this.lastGraze = t;
      const step = 2 ** (this.grazeStep / 12), pitch = 2200 * step;
      if (!this.sample('graze', .07, step, .1, pan)) this.tone(pitch, pitch * 1.2, .035, .018, 'sine', null, pan);
    }
    if (type === 'formation-broken' && !this.sample('bonus', .3, .89, .5, pan)) { [784, 622, 466].forEach((f, i) => this.tone(f, f * .98, .16, .08, 'square', t + i * .07, pan)); this.tone(1568, 1570, .2, .04, 'sine', t + .22, pan); }
    if (type === 'ace-down' && !this.sample('ace', .36, 1, 1, pan)) [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, f, .18, .11, 'square', t + i * .08, pan));
    if (type === 'split' && !this.sample('split', .26, 1, .4, pan)) { this.tone(980, 320, .14, .07, 'square', null, pan); this.burst(.1, .08, 5200, null, pan); }
    if (type === 'challenge-result') {
      const perfect = variant === 'perfect';
      if (!this.sample(perfect ? 'ace' : 'power-up', perfect ? .4 : .34, 1, 1)) {
        (perfect ? [523, 659, 784, 1046, 1318, 1568] : [392, 523, 659]).forEach((f, i) => this.tone(f, f, .22, .11, 'square', t + i * .1));
      }
    }
  }
  warble(duration, volume) {
    if (!this.context || this.muted) return;
    const t = this.context.currentTime, osc = this.context.createOscillator(), lfo = this.context.createOscillator();
    const depth = this.context.createGain(), gain = this.context.createGain();
    osc.type = 'triangle'; osc.frequency.setValueAtTime(330, t);
    lfo.frequency.setValueAtTime(7, t); depth.gain.setValueAtTime(90, t);
    gain.gain.setValueAtTime(.001, t); gain.gain.exponentialRampToValueAtTime(volume, t + .08);
    gain.gain.setValueAtTime(volume, t + duration - .2); gain.gain.exponentialRampToValueAtTime(.001, t + duration);
    lfo.connect(depth); depth.connect(osc.frequency); osc.connect(gain); gain.connect(this.master);
    this.trackSynth(osc, [gain]); this.trackSynth(lfo, [depth]);
    osc.start(t); lfo.start(t); osc.stop(t + duration + .02); lfo.stop(t + duration + .02);
  }
  update(playing, level = 0, mood = '', danger = 0, slow = false, wind = 0, engines = 0) {
    if (!playing && this.active) this.pause();
    this.active = playing;
    if (slow !== this.slow) {
      this.slow = slow;
      if (this.music) this.music.playbackRate = slow ? SLOW_MUSIC : 1;
    }
    this.updateMusic(playing, mood, level);
    if (!this.context || this.muted || !playing || this.context.state !== 'running') return;
    this.updateDanger(danger);
    this.playAmbience(level % AMBIENCE.length); this.playGale(wind); this.playEngines(engines);
  }
}
