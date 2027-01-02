// The game's sound, written to WAV files without anyone playing: whole runs slid through the game's
// own run and sound code, and rendered faster than they are heard.
//
//   node fun/alpenslide/tools/sound.mjs <out dir> [name ...]
//
// from the repository root. Needs playwright. Takes: `run` (the pilot, heard from behind the sled),
// `helmet` (the same from inside the helmet), `crash` (up every wall until it throws the slider off),
// `film` (the pilot, heard from cameras beside the run as the title screen and the replay hear it),
// `gale` (the helmet again, in a gale with snow in the air).
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';

const TAKES = { run: 84, helmet: 40, crash: 40, film: 45, gale: 40 };            // seconds of each
const [out = 'sound', ...asked] = process.argv.slice(2);
const root = resolve(new URL('../../..', import.meta.url).pathname);
const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.html': 'text/html' };
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    if (path === '/blank') { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>sound</title>'); return; }
    const body = await readFile(join(root, path));
    response.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    response.end(body);
  } catch { response.writeHead(404); response.end(); }
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const address = `http://127.0.0.1:${server.address().port}`;

let chromium;
try { ({ chromium } = createRequire(`${process.cwd()}/`)('playwright')); } catch { ({ chromium } = createRequire(import.meta.url)('playwright')); }
const browser = await chromium.launch();
await mkdir(out, { recursive: true });

for (const name of asked.length ? asked : Object.keys(TAKES)) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(name, e.message));
  page.on('console', (m) => console.log(name, m.text()));
  await page.goto(`${address}/blank`);
  const wav = await page.evaluate(async ([name, seconds]) => {
    const at = (file) => `/fun/alpenslide/${file}`;
    const [{ createTrack }, { createRun, medalFor }, { createPilot }, { createAudio }] = await Promise.all(['js/track.js', 'js/run.js', 'js/pilot.js', 'js/audio.js'].map((f) => import(at(f))));
    const read = async (file) => (await fetch(at(`data/${file}`))).json();
    const track = createTrack(await read('track.json')), line = await read('line.json');
    const run = createRun(track, line), pilot = createPilot(track);
    const RATE = 48000, STEP = 1 / 60;
    const ctx = new OfflineAudioContext(2, RATE * seconds, RATE), audio = createAudio({ context: ctx });
    audio.muted = false;

    // Where people stand: [from, to, side] along the run, as js/village.js has them.
    const CROWD = [[2, 40, 1], [4, 40, -1], [330, 372, -1], [500, 530, 1], [742, 800, -1], [980, 1012, -1], [1188, 1214, 1], [1496, 1540, -1], [1625, 1660, -1], [1700, 1760, 1], [1704, 1750, -1]];
    const crowd = (s) => {
      let near = 0, side = 0;
      for (const [a, b, where] of CROWD) { const k = Math.max(0, 1 - Math.hypot(Math.max(a - s, 0, s - b), 5) / 45); if (k > near) { near = k; side = where; } }
      return [near, side];
    };
    const BRIDGES = [1274, 1840], SPEAKERS = [22, 525, 758, 1508, 1722];    // as data/world.json and js/village.js have them
    const bendAt = (s) => track.bends.find((b) => s > b.from && s < b.to);
    const drive = name === 'crash' ? (sled) => ({ steer: -Math.sign(bendAt(sled.s)?.turn || 0), toes: 0 }) : pilot;
    const begun = 1.8;                   // on the block, under the bell
    let rubbed = 0, skew = 0, time = 0, side = -1, nextFoot = begun, heardFrom = 0, camera = -1;

    // Ten metres a second down the valley, in gusts, and heavy snow.
    const gale = () => {
      const gust = Math.sin(time * 0.37) * 0.5 + Math.sin(time * 0.83 + 1.3) * 0.3 + Math.sin(time * 1.9 + 0.4) * 0.2, speed = 10 * Math.max(0, 1 + 0.5 * gust);
      return { wind: Math.min(1, speed / 11), headwind: speed * 0.8, snowing: 1 };
    };

    function frame() {
      const { sled } = run;
      if (time === 0) { audio.start(); audio.announce(1.6); audio.bell(); }
      if (time >= nextFoot && (run.phase === 'block' || run.phase === 'push')) { side = -side; run.foot(side); audio.foot(side); nextFoot += 1 / 8; }
      let control = time < begun ? { steer: 0, toes: 0 } : drive(sled, STEP);
      if (run.phase === 'done') control = { steer: control.steer, toes: 1 };
      for (const [what, a] of run.advance(STEP, control)) {
        if (what === 'slam') audio.thud(a, { snow: sled.off && sled.plough > 0, body: sled.off, side: sled.q });
        else if (what === 'on') audio.thud(0.35);
        else if (what === 'split') { audio.beep(a === 4); audio.pass(); }
        else if (what === 'finish') { if (medalFor(a)) audio.pop(); audio.finish(medalFor(a)); audio.cheer(medalFor(a) ? 1 : 0.6); console.log('finish', a.toFixed(2), 'at', time.toFixed(1)); }
        else if (what === 'crash') { audio.thud(1); audio.clatter(); audio.gasp(); console.log('crash at', time.toFixed(1)); }
      }
      rubbed += sled.off ? 0 : sled.rub; skew += Math.abs(sled.yaw);
      const [near, crowdSide] = crowd(sled.s), still = run.phase === 'stopped';
      let ear = null;
      if (name === 'film') {
        // A camera every forty metres, five metres out from the middle of the run and two above it.
        const k = Math.floor(sled.s / 40), c = track.centre(k * 40 + 26), eye = [c.x - c.fz * 5, c.y + 2, c.z + c.fx * 5];
        const distance = Math.hypot(sled.pos[0] - eye[0], sled.pos[1] - eye[1], sled.pos[2] - eye[2]), cut = k !== camera;
        ear = { distance, closing: cut ? 0 : Math.max(-50, Math.min(50, (distance - heardFrom) / STEP)), pan: Math.max(-1, Math.min(1, (k * 40 + 26 - sled.s) / 12)) };
        heardFrom = distance; camera = k;
      }
      audio.update(STEP, {
        riding: sled.air > 0 || sled.off ? 0 : 0.3 + 0.7 * run.on, speed: still ? 0 : sled.speed, load: sled.load, rub: sled.off || still ? 0 : sled.rub, side: sled.q, yaw: sled.yaw,
        toes: control.toes, plough: sled.off ? sled.plough || 0 : 0, fall: sled.off && !sled.rest ? sled.speed : 0, tumble: sled.tumble || 0, near,
        under: sled.off ? 0 : Math.max(0, ...BRIDGES.map((s) => 1 - Math.abs(sled.s - s) / 9)), speaker: Math.max(0, ...SPEAKERS.map((s) => 1 - Math.abs(sled.s - s) / 50)), speakerSide: name === 'film' ? 0 : -0.5, crowdSide, inside: (name === 'helmet' || name === 'gale') && !sled.off, ear, ...(name === 'gale' ? gale() : {}),
      });
      if (Math.round(time / STEP) % 240 === 0) console.log(time.toFixed(0).padStart(3), run.phase.padEnd(6), `${sled.s.toFixed(0)} m`, `${(sled.speed * 3.6).toFixed(0)} km/h`, `${sled.load.toFixed(1)} g`, `rub ${(rubbed / 240).toFixed(2)}`, `yaw ${(skew / 240).toFixed(3)}`), rubbed = skew = 0;
      time += STEP;
    }

    frame();
    const tick = () => { frame(); if (time + STEP < seconds) ctx.suspend(time).then(tick); ctx.resume(); };
    ctx.suspend(STEP).then(tick);
    const sound = await ctx.startRendering();
    const frames = sound.length, bytes = new Uint8Array(44 + frames * 4), view = new DataView(bytes.buffer);
    const text = (where, word) => { for (let i = 0; i < word.length; i++) view.setUint8(where + i, word.charCodeAt(i)); };
    text(0, 'RIFF'); view.setUint32(4, 36 + frames * 4, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
    view.setUint32(24, RATE, true); view.setUint32(28, RATE * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * 4, true);
    const left = sound.getChannelData(0), right = sound.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      view.setInt16(44 + i * 4, Math.max(-1, Math.min(1, left[i])) * 32767, true);
      view.setInt16(46 + i * 4, Math.max(-1, Math.min(1, right[i])) * 32767, true);
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(binary);
  }, [name, TAKES[name]]);
  await writeFile(join(out, `${name}.wav`), Buffer.from(wav, 'base64'));
  console.log(`${name}.wav`);
  await page.close();
}
await browser.close();
server.close();
