// Required Notice: Copyright (c) 2026 Protocodus (https://protocodus.cz)
(() => {
  'use strict';
  const $ = (s) => document.getElementById(s),
    el = (t) => document.createElement(t),
    clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(x, b));
  const { keys, scales, patches } = window.StrengBank,
    clips = window.StrengPerformances,
    m = window.StrengArt;
  const by = Object.fromEntries(keys.map((k, i) => [k, i])),
    pct = (x) => Math.round(x * 100) + '%',
    signed = (x) => (x > 0.005 ? '+' : '') + Math.round(x * 100) + '%';
  const instruments = ['Cello', 'Viola', 'Violin'],
    limits = [
      [36, 81],
      [48, 93],
      [55, 105]
    ],
    titles = ['Détaché', 'Legato', 'Sustain', 'Con sordino', 'Marcato', 'Staccato', 'Pizzicato'],
    pages = ['Player', 'Sound', 'Mics', 'Mod wheel'];
  const choices = { instrument: instruments, articulation: titles, player_page: pages, ...m.pop };
  let values = patches[0].values.slice(),
    initial = values.slice(),
    name = patches[0].name,
    program = 0,
    page = 0,
    back = false,
    fold = false,
    dirty = false;
  let initialPerformance = true,
    clip = clips[0],
    source = 0,
    loop = false,
    running = false,
    loading = false,
    activity = null,
    artCue = null,
    time = 0,
    seq = 0,
    adjusted = false;
  let ac,
    node,
    creating,
    cpu,
    outline = '',
    queue = false,
    infoTimer,
    noticeTimer,
    midi = null,
    oct = 60,
    autoOct = true;
  let active = [],
    touches = new Map(),
    notes = new Map(),
    textures = {},
    refs = new Map(),
    gateQueue = [],
    keysDown = new Set();
  const val = (k) => values[by[k]],
    raw = (k) => (k === 'player_page' ? page : Math.round(val(k) * scales[by[k]]));
  const family = () => raw('instrument'),
    range = () => limits[family()],
    inRange = (n) => n >= range()[0] && n <= range()[1];
  const stroke = () => artCue ?? raw('articulation'),
    hand = () => (stroke() === 6 ? 3 : val('manual_bowing') >= 0.5 ? 2 : stroke() === 5 ? 1 : 0);
  const now = (k) =>
    running && activity
      ? ({
          bow: activity.pos,
          bow_lift: activity.lift,
          dynamics: activity.dyn,
          mod_wheel: activity.mod,
          wheel_fine: activity.fine,
          expression: activity.expr
        }[k] ?? val(k))
      : val(k);
  const view = () => (fold ? 'folded_' : '') + (back ? 'back' : 'front');
  const flip = (b, yes) => b.setAttribute('aria-pressed', String(!!yes));
  const nameOf = (n) =>
    ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][n % 12] + (Math.floor(n / 12) - 2);
  const desc = {
    instrument: [
      'Instrument',
      'Choose the body, strings and playable range. The pitch stays at concert tuning.'
    ],
    articulation: [
      'Articulation',
      'Choose the stroke. A cue key can change the playing technique while you hold a note.'
    ],
    players: [
      'Players',
      'One player can bow neighbouring strings. A section divides its players across the held notes.'
    ],
    dynamics: ['Dynamics', 'Playing effort shapes tone, speed and level. The final trim is on Sound.'],
    position: [
      'Contact',
      'Move from over the fingerboard toward the bridge for a brighter, more focused sound.'
    ],
    vibrato: [
      'Vibrato',
      'How far a stopped finger rocks around the note. Open strings have no finger vibrato.'
    ],
    attack: ['Attack', 'Give the bow more time to speak at the start of the stroke.'],
    tremolo: ['Tremolo', 'Turn up from zero to repeat short changes of bow direction automatically.'],
    speed: ['Speed', 'Set the travelling speed of the hair for automatic strokes.'],
    pressure: ['Pressure', 'Set how firmly the hair presses on the string.'],
    legato_time: ['Release', 'How quickly the hand damps a note after the key lifts.'],
    rebow: ['Re-bow', 'Reverse the moving bow under the notes you are holding.'],
    imperfections: [
      'Imperfections',
      'Vary each player’s landing, touch, vibrato and steadiness. Zero keeps section spread separate.'
    ],
    spread: ['Spread', 'Open out the seats, timing and tuning of the players in the section.'],
    space: ['Space', 'Choose the acoustic environment. Dry leaves only the instruments.'],
    reverb: ['Reverb', 'How much room returns to the mix. Select a space first.'],
    volume: ['Volume', 'Trim the output while keeping the bow behaviour unchanged.'],
    dynamics_mode: [
      'Pedal · CC11',
      'Select playing effort or a change in output level for the expression pedal.'
    ],
    manual_bowing: ['Bow mode', 'In Manual hold a note and move the bow. Rest your hand to end the stroke.'],
    bow: [
      'Bow position',
      'Move the grip along the hair. Your movement sets the speed and direction, with inertia.'
    ],
    keyswitches: [
      'Low keys',
      'Use MIDI 24–32 for articulation, tremolo and a new stroke. Find them under Performance controls.'
    ],
    bow_texture: ['Texture', 'Bring out the grain of hair and rosin without changing pressure or tuning.'],
    bow_lift: ['Lift', 'Reduce contact gradually. Lift fully to return in silence while the string rings.'],
    bow_tilt: ['Tilt', 'Roll between the flat ribbon and the edge of the hair.'],
    vibrato_rate: [
      'Vibrato rate',
      'Adjust how quickly the finger rocks. Each player keeps an individual rate.'
    ],
    vibrato_onset: ['Vibrato onset', 'Control how long the player waits before leaning into vibrato.'],
    string_choice: [
      'String',
      'Suggest a string, from the lowest IV to the highest I. The player chooses a reachable alternative.'
    ],
    pitch_wheel: ['Bend', 'Drag up or down for two semitones of bend. Release to return to concert pitch.'],
    mod_wheel: [
      'Mod wheel',
      'At zero you hear the positions of the dials. Use Mod wheel to change the amounts.'
    ],
    wheel_fine: ['Fine · CC33', 'The seven low bits of the most recent high-resolution wheel message.'],
    mic_close: ['Close', 'Hear the fingers, the bow hair and the wood at close range.'],
    mic_live: ['Live', 'Bring the desks together in a spaced stereo pair.'],
    mic_xy: ['XY', 'A focused stereo image from two microphones angled across the players.'],
    mic_distant: ['Distant', 'Hear more of the room and less of the bow noise. Set Space and Reverb on Sound.'],
    player_page: [
      'Controls',
      'Player sets the gestures, Sound sets the room, Mics blends four pairs and Mod wheel assigns amounts.'
    ],
    expression: ['Expression', 'CC11 follows the Pedal choice on Mod wheel.'],
    sustain_pedal: ['Pedal', 'Hold notes after releasing the keys.'],
    vibrato_cc: ['Additional vibrato', 'CC21 adds to the depth of vibrato.']
  };
  function explain(k) {
    if (k.startsWith('mod_') && k !== 'mod_wheel') {
      const base = k.slice(4),
        cut = base === 'volume' || base === 'speed';
      return [
        explain(base)[0] + (cut ? ' cut' : ' amount'),
        cut
          ? 'How much to subtract at full wheel. Zero wheel always leaves the dial value intact.'
          : 'Set how far the wheel moves this control in either direction. The centre leaves it unchanged.'
      ];
    }
    if (k === 'legato_time') {
      if (hand() === 3)
        return ['Scatter', 'Spread the plucks in time. Hold a chord with several players to hear the spacing.'];
      if (hand() === 1) return ['Length', 'Adjust how long an automatic staccato stroke stays on the string.'];
      if (stroke() === 1)
        return [
          'Legato time',
          'Shape shifts between overlapping notes. Some string changes need a new placement.'
        ];
    }
    if (k === 'rebow' && hand() === 1) return ['Repeat', 'Bounce the bow again on held notes.'];
    if (hand() === 3) {
      const p = {
        speed: ['Pull', 'How far the fingertip draws the string before release.'],
        pressure: ['Finger', 'Control the firmness of the stopped note.'],
        bow_texture: ['Knock', 'Accentuate the small wooden knock as the fingertip releases the string.'],
        rebow: ['Pluck', 'Pluck the held notes again.'],
        position: ['Contact', 'Move the plucking finger along the string, toward the bridge.'],
        attack: ['Attack', 'Shape the edge of the pluck.']
      };
      if (p[k]) return p[k];
    }
    return desc[k] || [k, ''];
  }
  function pretty(k, v = now(k)) {
    if (k === 'player_page') return pages[page];
    if (choices[k]) return choices[k][raw(k)];
    if (k === 'players') return raw(k) + 1 + (raw(k) ? ' players' : ' player');
    if (k === 'manual_bowing') return v >= 0.5 ? 'Manual' : 'Auto';
    if (k === 'pitch_wheel') return ((v - 0.5) * 4).toFixed(2) + ' st';
    if (k === 'wheel_fine') return String(Math.round(v * 127));
    if (k === 'rebow') return v ? 'On' : '';
    if (k === 'bow') return v < 0.005 ? 'Frog' : v > 0.995 ? 'Tip' : pct(v);
    return k.startsWith('mod_') && !['mod_wheel', 'mod_speed', 'mod_volume'].includes(k)
      ? signed(2 * v - 1)
      : pct(v);
  }
  function notice(text, delay = 3700) {
    clearTimeout(noticeTimer);
    $('msg').hidden = false;
    $('msg').textContent = text;
    if (delay) noticeTimer = setTimeout(() => ($('msg').hidden = true), delay);
  }
  function hint() {
    const m = hand();
    $('readout').textContent = back ? 'Rear connections' : instruments[family()] + ' · ' + pretty('players');
    $('tip').textContent = back
      ? 'CV and audio sockets are available in Reason. Return to the front to edit the sound.'
      : m === 2
        ? 'Hold a key and slide the grip along the bow. Stand still to stop.'
        : m === 3
          ? 'Press a key to pluck. Hold a chord, then use Pluck to repeat it.'
          : 'Play the keys below. Drag a knob up or down. Double-click to reset.';
  }
  function show(k) {
    if (!k) return;
    const [a, b] = explain(k);
    $('readout').textContent = [a, pretty(k)].filter(Boolean).join(' · ');
    $('tip').textContent = b;
    clearTimeout(infoTimer);
    infoTimer = setTimeout(hint, 4400);
  }
  function playingInfo() {
    const manual = hand() === 2,
      pizz = hand() === 3;
    $('mode').textContent = titles[stroke()] + ' · ' + (pizz ? 'Plucked' : manual ? 'Manual bow' : 'Auto bow');
    $('gesture').textContent = pizz
      ? 'Use Pull for the strength of the pluck, Scatter for the timing and Knock for the release sound.'
      : manual
        ? 'Hold a key and move the bow. The players follow your position with momentum. Turn up Lift for a silent return.'
        : [
            'Give each note its own stroke. A held key turns the bow automatically near the end of the hair.',
            'Overlap notes to change fingers. A player can shift on one string or cross to the next.',
            'Let a held note grow after the bow catches the string. Re-bow changes direction under your fingers.',
            'The mute changes the response of the bridge. Listen for a softer edge to each note.',
            'The bow bites briefly and releases some pressure. Use velocity to make the accent speak.',
            'A short stroke leaves the string. Set Length to choose its duration and Repeat to bounce again.'
          ][stroke()];
  }
  function visible(w) {
    const n = (+(val('manual_bowing') >= 0.5) * 7 + stroke()) * 4 + page;
    return w.mask[n] === '1' && (!w.visibility_switch || raw('keyswitches') === 1);
  }
  function which(w) {
    let k = w.prop;
    if (w.kind === 'radio_button') return +(raw(k) === w.index);
    if (!k || w.frames === 1 || k[0] === '/') return 0;
    if (k === 'note_on') return +(active.length > 0 || notes.size > 0);
    if (k === 'hand_layout') return hand();
    if (k === 'playing_articulation') return stroke();
    if (['instrument', 'players', 'player_page'].includes(k)) return raw(k);
    return Math.round(clamp(now(k)) * (w.frames - 1));
  }
  const canvas = $('rack'),
    ctx = canvas.getContext('2d', { alpha: false });
  function plate(k, n, x, y, w, h) {
    const t = m.textures[k],
      sheet = textures[k][Math.floor(n / t.step)];
    ctx.drawImage(sheet, 0, (n % t.step) * t.h, t.w, t.h, x, y, w, h);
  }
  // The browser uses its own patch icons and rear connections.
  function rackHardware(w) {
    const { kind, x, y, w: width, h: height } = w;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = '#80644a';
    ctx.lineWidth = 0.8;
    const box = (x, y, a, b, r, fill) => {
      ctx.beginPath();
      ctx.roundRect(x, y, a, b, r);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.stroke();
    };
    const dot = (radius, fill) => {
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.stroke();
    };
    if (kind === 'device_name') box(0, 0, width, height, 2, '#d7c6a9');
    else if (kind === 'patch_browse_group') {
      for (const [x, y, a, b] of [
        [0, 0, 19, 10],
        [0, 11, 19, 10],
        [20, 0, 18, 21],
        [39, 0, 18, 21]
      ])
        box(x, y, a, b, 2, '#2f241d');
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#eddabe';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke(
        new Path2D(
          'M6 6 L9.5 3 L13 6 M6 14 L9.5 17 L13 14 M23.5 7 L27 7 L29 9 L34 9 L34 15 L23.5 15 Z M48 5 L48 12 M44.5 9 L48 12.5 L51.5 9 M43 13 L43 16 L53 16 L53 13'
        )
      );
    } else if (kind === 'cv_trim_knob') {
      dot(9, '#171310');
      dot(7, '#332a24');
      ctx.strokeStyle = '#eccb92';
      ctx.lineWidth = 1.6;
      ctx.stroke(new Path2D('M10 3 L10 8'));
    } else if (kind.endsWith('_socket')) {
      const radius = Math.min(width, height) / 2;
      dot(radius - 0.3, '#201711');
      dot(radius * 0.78, '#b89c70');
      dot(radius * 0.53, '#0e0a09');
    }
    ctx.restore();
  }
  function paint() {
    queue = false;
    let v = view(),
      height = fold ? 30 : 483;
    if (!ensureVisible(v)) return;
    if (canvas.height !== height * 2) canvas.height = 2 * height;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    plate(m.controls[v], 0, 0, 0, 754, height);
    let labels = [];
    for (const w of m.view[v]) {
      if (!visible(w)) continue;
      let { kind, asset, x, y, prop: k } = w;
      if (kind === 'placeholder') continue;
      if (asset) plate(asset, which(w), x, y, w.w, w.h);
      else rackHardware(w);
      let text =
        kind === 'patch_name'
          ? name
          : kind === 'popup_button' || kind === 'value_display'
            ? pretty(k)
            : kind === 'device_name'
              ? 'Streng 1'
              : null;
      if (text) labels.push([w, text]);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let [w, t] of labels) {
      const tape = w.kind === 'device_name';
      ctx.font = '600 ' + (tape ? 10 : 11.5) + 'px Arial, sans-serif';
      ctx.fillStyle = tape ? '#242220' : w.kind === 'value_display' ? '#fbce8b' : '#fff4e3';
      ctx.fillText(t, w.x + w.w / 2, w.y + w.h / 2 + 0.5, w.w - 4);
    }
    canvas.dataset.ready = 'true';
  }
  function draw() {
    if (!queue) {
      queue = true;
      requestAnimationFrame(paint);
    }
  }
  function options(sel, ls) {
    sel.replaceChildren(...ls.map(([t, v]) => new Option(t, v)));
  }
  // Decode only the artwork the player can see. Loading a rear panel or a
  // different tab must never delay the first playable frame.
  const pendingImages = new Map();
  function loadSheet(key) {
    if (textures[key]) return;
    if (!pendingImages.has(key)) {
      const loading = Promise.all(
        m.textures[key].paths.map(async (path) => {
          const image = new Image();
          image.src = './art/' + path;
          await image.decode();
          return image;
        })
      )
        .then((sheets) => {
          textures[key] = sheets;
        })
        .finally(() => pendingImages.delete(key));
      pendingImages.set(key, loading);
    }
    return pendingImages.get(key);
  }
  function ensureVisible(v) {
    const missing = new Set();
    if (!textures[m.controls[v]]) missing.add(m.controls[v]);
    for (const w of m.view[v]) if (w.asset && !textures[w.asset] && visible(w)) missing.add(w.asset);
    if (!missing.size) return true;
    const box = $('rackbox');
    if (box.getAttribute('aria-busy') === 'true' || box.dataset.failed === 'true') return false;
    box.setAttribute('aria-busy', 'true');
    canvas.dataset.ready = 'false';
    Promise.all([...missing].map(loadSheet))
      .then(() => {
        box.setAttribute('aria-busy', 'false');
        draw();
      })
      .catch(() => {
        box.setAttribute('aria-busy', 'false');
        box.dataset.failed = 'true';
        notice('Some panel images could not load. Retry to see all controls.', 0);
        $('retry').hidden = false;
      });
    return false;
  }
  function defaults(k) {
    return initial[by[k]];
  }
  const discrete = (k) =>
    ['manual_bowing', 'keyswitches', 'dynamics_mode', 'rebow', 'sustain_pedal'].includes(k);
  const normalize = (k, v) => {
    let r = clamp(Number(v)),
      s = scales[by[k]];
    return s > 1 || discrete(k) ? Math.round(r * s) / s : k === 'wheel_fine' ? Math.round(127 * r) / 127 : r;
  };
  function update(k, v, announce = true) {
    if (k !== 'player_page') initialPerformance = false;
    if (k === 'sustain_pedal') pedalOwner = null;
    if (k === 'player_page') {
      page = clamp(Math.round(v), 0, 3);
      refresh();
      if (announce) show(k);
      return;
    }
    if (!(k in by) || !Number.isFinite(+v)) return;
    const i = by[k],
      old = values[i];
    v = normalize(k, v);
    if (k === 'articulation') artCue = null;
    if (k === 'instrument' && old !== v) releaseKeys(true);
    values[i] = v;
    if (k === 'mod_wheel') values[by.wheel_fine] = 0;
    if (k !== 'pitch_wheel' && k !== 'rebow' && k !== 'sustain_pedal' && k !== 'vibrato_cc')
      dirty = values.some((q, i) => q !== initial[i] && i !== 11 && i !== 48 && i < 52);
    post({ kind: 'parameter', i, value: v });
    if (k === 'instrument' && old !== v) {
      autoOct = true;
      rebuildPiano();
    }
    if (['instrument', 'articulation', 'manual_bowing', 'keyswitches', 'space'].includes(k)) refresh();
    else {
      draw();
      reflect();
      performanceText();
    }
    if (announce) show(k);
  }
  function attachControl(b, k, w) {
    const hor = w.w > 100,
      slider = w.kind === 'sequence_fader' || k === 'mod_wheel' || k === 'pitch_wheel';
    b.role = 'slider';
    b.setAttribute('role', 'slider');
    b.classList.toggle('horizontal', hor);
    const max = k === 'players' ? 16 : k === 'wheel_fine' ? 127 : 100;
    b.setAttribute('aria-valuemin', k === 'players' ? 1 : 0);
    b.setAttribute('aria-valuemax', max);
    const fine = k === 'players' ? 1 / 15 : k === 'wheel_fine' ? 1 / 127 : 0.01;
    let drag = null;
    function move(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const box = b.getBoundingClientRect();
      let x = drag.v + (hor ? e.clientX - drag.x : drag.y - e.clientY) / (e.shiftKey ? 880 : 145);
      if (slider && !e.shiftKey) {
        if (hor) x = ((e.clientX - box.left) / box.width - 0.047) / 0.906;
        else if (k === 'pitch_wheel') x = 0.5 + (drag.y - e.clientY) / (box.height * 0.79);
        else x = (0.922 - (e.clientY - box.top) / box.height) / 0.844;
      }
      update(k, x);
    }
    b.onpointerdown = (e) => {
      if (e.button !== 0 || drag) return;
      e.preventDefault();
      b.focus({ preventScroll: true });
      b.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, v: val(k) };
      show(k);
      if (slider) move(e);
    };
    b.onpointermove = move;
    b.onlostpointercapture = () => {
      drag = null;
      if (k === 'pitch_wheel') update(k, 0.5);
    };
    b.ondblclick = () => update(k, k === 'pitch_wheel' ? 0.5 : defaults(k));
    b.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.code];
      if (d == null && !['Home', 'End', 'Enter', 'Space'].includes(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      update(
        k,
        d != null
          ? val(k) + d * fine * (e.shiftKey && max === 100 ? 0.1 : 1)
          : e.code === 'Home'
            ? 0
            : e.code === 'End'
              ? 1
              : defaults(k)
      );
    };
    b.onkeyup = (e) => {
      if (k === 'pitch_wheel' && /Arrow|Home|End|Page/.test(e.code)) update(k, 0.5);
    };
  }
  function describe(b, k, w) {
    b.dataset.ctrl = k;
    b.setAttribute('aria-label', w.kind === 'radio_button' ? choices[k][w.index] : explain(k)[0]);
    b.title = w.kind === 'radio_button' ? choices[k][w.index] : explain(k).join(' · ');
    b.onpointerenter = () => show(k);
    b.onfocus = () => show(k);
  }
  function overlay() {
    const stamp = [view(), page, hand(), stroke(), raw('keyswitches')].join('/');
    if (outline === stamp) return;
    outline = stamp;
    const focus = document.activeElement?.id;
    const o = $('overlay');
    o.replaceChildren();
    function place(t, w, id) {
      let b = el(t);
      b.id = id;
      b.className = 'hot';
      Object.assign(b.style, {
        left: (w.x / 754) * 100 + '%',
        top: (w.y / (fold ? 30 : 483)) * 100 + '%',
        width: (w.w / 754) * 100 + '%',
        height: (w.h / (fold ? 30 : 483)) * 100 + '%'
      });
      o.append(b);
      return b;
    }
    for (const w of m.view[view()]) {
      const { prop: k, kind, g, asset } = w;
      if (!visible(w)) continue;
      if (kind === 'patch_browse_group') {
        for (const [x, y, a, z, id, text, fn] of [
          [0, 0, 20, 11, 'up', 'Previous patch', () => browse(-1)],
          [0, 11, 20, 11, 'down', 'Next patch', () => browse(1)],
          [20, 0, 19, 22, 'load', 'Open a patch', () => $('localFile').click()],
          [39, 0, 19, 22, 'write', 'Save patch', savePatch]
        ]) {
          let b = place('button', { x: w.x + x, y: w.y + y, w: a, h: z }, 'hot-' + id);
          b.title = text;
          b.setAttribute('aria-label', text);
          b.onclick = fn;
        }
        continue;
      }
      if (kind === 'patch_name') {
        const b = place('select', w, 'rack-patch');
        b.setAttribute('aria-label', 'Recall a sound');
        b.title = 'Choose a sound';
        b.onchange = () => loadPatch(+b.value);
        continue;
      }
      if (kind === 'device_name' || kind === 'sequence_meter' || kind === 'placeholder' || k?.startsWith('/'))
        continue;
      if (kind === 'popup_button') {
        const b = place('select', { ...w, x: w.x - 4, y: w.y - 6, w: w.w + 8, h: w.h + 12 }, w.name);
        describe(b, k, w);
        options(
          b,
          m.pop[k].map((t, j) => [t, j])
        );
        b.onchange = () => update(k, +b.value / scales[by[k]]);
        continue;
      }
      const b = place('button', w, w.name);
      describe(b, k, w);
      if (kind === 'radio_button') {
        b.dataset.index = w.index;
        b.onclick = () => update(k, k === 'player_page' ? w.index : w.index / scales[by[k]]);
      } else if (kind === 'toggle_button') {
        b.onclick = (e) => {
          const r = b.getBoundingClientRect();
          update(k, e.detail ? (e.clientX - r.left > r.width / 2 ? 1 : 0) : 1 - raw(k));
        };
      } else if (kind === 'momentary_button') {
        b.onpointerdown = (e) => {
          if (e.button === 0) {
            b.setPointerCapture(e.pointerId);
            update(k, 1);
          }
        };
        b.onlostpointercapture = b.onblur = () => {
          if (raw(k)) update(k, 0);
        };
        b.onkeydown = (e) => {
          if (['Space', 'Enter'].includes(e.code) && !e.repeat) {
            e.preventDefault();
            update(k, 1);
          }
        };
        b.onkeyup = () => update(k, 0);
        b.onclick = (e) => {
          if (!e.detail && !e.pointerType && !raw(k)) {
            update(k, 1);
            setTimeout(() => update(k, 0), 75);
          }
        };
      } else attachControl(b, k, w);
    }
    if (focus && $(focus) && o.contains($(focus))) $(focus).focus({ preventScroll: true });
  }
  function reflect() {
    for (const b of $('overlay').querySelectorAll('[data-ctrl]')) {
      const k = b.dataset.ctrl;
      if (b.dataset.index != null) flip(b, +b.dataset.index === raw(k));
      else if (b.tagName === 'SELECT') b.value = String(raw(k));
      else if (b.getAttribute('role') === 'slider') {
        b.setAttribute(
          'aria-valuenow',
          k === 'players' ? raw(k) + 1 : Math.round(now(k) * (k === 'wheel_fine' ? 127 : 100))
        );
        b.setAttribute('aria-valuetext', pretty(k));
      } else flip(b, raw(k));
    }
    for (let b of [$('patch'), $('rack-patch')].filter(Boolean)) {
      const marker = program + '|' + name + '|' + dirty;
      if (marker !== b.dataset.marker) {
        const ls = patches.map((p, j) => [p.name, j]);
        if (program < 0 || dirty) ls.unshift([name + (dirty ? ' · edited' : ''), -1]);
        options(b, ls);
        b.value = program < 0 || dirty ? '-1' : String(program);
        b.dataset.marker = marker;
      }
    }
    for (let e of document.querySelectorAll('#lanes input')) {
      const k = e.dataset.name;
      e.value = Math.round(now(k) * 127);
      e.nextElementSibling.textContent = e.value;
    }
    flip($('pedal'), raw('sustain_pedal'));
    flip($('fold'), fold);
    flip($('side'), back);
    $('side').textContent = back ? 'Front' : 'Back';
    $('fold').textContent = fold ? 'Unfold' : 'Fold';
    $('rack').setAttribute('aria-label', 'Streng ' + view().replace('_', ' ') + ' panel');
  }
  function refresh() {
    overlay();
    reflect();
    draw();
    playingInfo();
    performanceText();
    cueKeys();
    hint();
  }
  function savePatch() {
    const lines = [
      '<?xml version="1.0"?>',
      '<JukeboxPatch version="1.0">',
      '    <DeviceNameInEnglish>Streng Bowed Strings</DeviceNameInEnglish>',
      '    <Properties deviceProductID="cz.protocodus.Streng" deviceVersion="0.56.0d1">',
      '        <Object name="custom_properties">'
    ];
    keys.forEach((k, i) => {
      if (i >= 48 && ![49, 50, 51].includes(i)) return;
      const n = k === 'rebow' ? 0 : +(values[i] * scales[i]).toFixed(9);
      lines.push('            <Value property="' + k + '" type="number">' + n + '</Value>');
    });
    lines.push(
      '            <Value property="factory_patch" type="number">0</Value>',
      '        </Object>',
      '    </Properties>',
      '</JukeboxPatch>',
      ''
    );
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'application/xml' }));
    let a = el('a');
    a.dataset.analyticsIgnore = '';
    a.href = url;
    a.download =
      name
        .replace(/[^\p{L}\d ._-]+/gu, ' ')
        .trim()
        .slice(0, 68) + '.repatch';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }
  async function openPatch(file) {
    if (!file) return;
    try {
      if (file.size > 32768) throw Error('Oversized patch');
      const p = new DOMParser().parseFromString(await file.text(), 'application/xml');
      const obj = p.querySelector(
        'JukeboxPatch > Properties[deviceProductID="cz.protocodus.Streng"][deviceVersion^="0.56.0"] > Object[name="custom_properties"]'
      );
      if (!obj || p.querySelector('parsererror')) throw Error('Wrong device or version');
      const vals = patches[0].values.slice(),
        seen = new Set();
      for (const n of obj.children) {
        const k = n.getAttribute('property'),
          v = Number(n.textContent);
        if (k === 'factory_patch') continue;
        if (
          n.tagName !== 'Value' ||
          !(k in by) ||
          !n.textContent.trim() ||
          seen.has(k) ||
          n.getAttribute('type') !== 'number' ||
          !Number.isFinite(v) ||
          v < 0 ||
          v > scales[by[k]] ||
          (scales[by[k]] > 1 && !Number.isInteger(v))
        )
          throw Error('Invalid value');
        seen.add(k);
        vals[by[k]] = normalize(k, v / scales[by[k]]);
      }
      if (!keys.slice(0, 48).every((k) => seen.has(k))) throw Error('Incomplete file');
      vals[11] = 0;
      vals[48] = 0.5;
      vals[52] = 0;
      vals[53] = 0;
      recall(vals, file.name.replace(/\.(repatch|xml)$/i, ''), -1);
    } catch (e) {
      notice('Choose a complete Streng 0.56.0 patch. ' + e.message + '.');
    }
    $('localFile').value = '';
  }
  function recall(vals, title, p) {
    initialPerformance = false;
    stop(false);
    name = title;
    program = p;
    initial = vals.slice();
    values = initial.slice();
    dirty = false;
    page = p === -2 && clip.group === 'Mic positions' ? 2 : 0;
    fold = back = false;
    source = 0;
    artCue = null;
    autoOct = true;
    rebuildPiano();
    refresh();
    transport();
    post({ kind: 'preset', patch: values, seq });
  }
  function loadPatch(p) {
    if (p >= 0 && p < patches.length) recall(patches[p].values, patches[p].name, p);
  }
  function browse(delta) {
    loadPatch(
      program < 0 ? (delta === 1 ? 0 : patches.length - 1) : (program + delta + patches.length) % patches.length
    );
  }
  async function engine() {
    // Current browsers use SIMD. Some mobile builds expose scalar Wasm only.
    for (const name of ['simd', 'scalar']) {
      try {
        const response = await fetch('./dsp/streng-' + name + '.wasm');
        if (!response.ok) throw Error('Streng ' + response.status);
        const module = await WebAssembly.compile(await response.arrayBuffer());
        $('engine').dataset.renderer = name;
        return module;
      } catch (error) {
        if (name === 'scalar') throw error;
      }
    }
  }
  function post(d) {
    node?.port.postMessage(d);
  }
  function soundProblems(e) {
    console.warn('Streng preview', e);
    notice('Audio could not start. Try a current browser with Web Audio enabled.', 0);
    loading = running = false;
    gateQueue = [];
    transport();
  }
  async function enable() {
    if (!ac) ac = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    if (ac.state !== 'running') await ac.resume();
    if (node) return node;
    if (!creating) {
      creating = (async () => {
        if (ac.sampleRate !== 48000 || !ac.audioWorklet) throw Error('48 kHz AudioWorklet unavailable');
        {
          if (!cpu)
            cpu = engine().catch((error) => {
              cpu = null;
              throw error;
            });
          const [module] = await Promise.all([cpu, ac.audioWorklet.addModule('./processor.js')]);
          const n = new AudioWorkletNode(ac, 'streng-instrument', {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            processorOptions: { module, patch: values }
          });
          n.port.onmessage = (e) => receive(e.data);
          n.onprocessorerror = () => {
            n.disconnect();
            node = null;
            soundProblems('processor error');
          };
          n.connect(ac.destination);
          node = n;
          post({ kind: 'preset', patch: values, seq });
          drain();
          return n;
        }
      })();
    }
    try {
      return await creating;
    } finally {
      creating = null;
    }
  }
  async function reference(c) {
    const k = c.ref || c.slug;
    // Three perspectives fit in memory together. Long listening sessions
    // should not retain decoded stereo buffers for an entire library.
    if (refs.has(k)) return refs.get(k);
    if (refs.size >= 3) refs.delete(refs.keys().next().value);
    const pending = (async () => {
      const response = await fetch('./recordings/' + k + '.wav');
      if (!response.ok) throw Error('Recording ' + response.status);
      const b = await ac.decodeAudioData(await response.arrayBuffer());
      if (b.length !== c.frames || b.numberOfChannels !== 2) throw Error('unmatched reference');
      return [b.getChannelData(0).slice(), b.getChannelData(1).slice()];
    })();
    refs.set(k, pending);
    try {
      return await pending;
    } catch (e) {
      if (refs.get(k) === pending) refs.delete(k);
      throw e;
    }
  }
  function receive(d) {
    if (d.kind === 'played') {
      // The worklet sends this once, for the first playable note. No
      // performance data, edit history or filenames enter analytics.
      try {
        if (ac.state === 'running' && window.protocodusAnalytics?.isEnabled())
          window.protocodusAnalytics.track('instrument_play');
      } catch {
        /* Playback is independent of analytics. */
      }
      return;
    }
    if (d.kind === 'ready') {
      $('engine').textContent = 'Ready · ' + d.rate / 1000 + ' kHz';
      return;
    }
    if (d.kind === 'error') {
      soundProblems('invalid sample');
      return;
    }
    if (d.seq !== seq) return;
    if (d.kind === 'end') {
      running = loading = false;
      activity = null;
      time = 0;
      active = [];
      highlight();
      draw();
      transport();
      return;
    }
    if (d.kind !== 'status') return;
    active = d.active;
    activity = d;
    if (running && d.playing) time = d.at;
    if (artCue !== null && d.art !== artCue) {
      artCue = d.art;
      refresh();
    }
    if (d.limited && !adjusted) {
      adjusted = true;
      notice('The monitor reached its peak ceiling. Lower Volume for more headroom.');
    }
    highlight();
    draw();
    reflect();
    progress();
  }
  function transport() {
    $('play').textContent = loading ? 'Cancel' : running ? 'Stop' : 'Play';
    flip($('model'), !source);
    flip($('real'), source);
    flip($('repeat'), loop);
    $('playhead').classList.toggle('on', running);
    progress();
    performanceText();
  }
  function performanceText() {
    const edit = !initialPerformance && (program !== -2 || dirty);
    $('restore').hidden = !edit;
    $('now').textContent = running
      ? source
        ? 'Recording · fixed gain'
        : 'Live Streng · ' + pretty('players')
      : edit
        ? 'Play uses your current sound.'
        : 'The keys play Streng. Play starts the comparison.';
  }
  function progress() {
    $('time').textContent = (time / 48000).toFixed(1) + ' / ' + clip.duration.toFixed(1) + ' s';
    $('playhead').style.left = 100 * clamp(time / clip.frames) + '%';
  }
  function stop(reset = true) {
    seq++;
    pedalOwner = null;
    gateQueue = [];
    notes.clear();
    touches.clear();
    keysDown.clear();
    running = loading = adjusted = false;
    time = 0;
    activity = null;
    active = [];
    artCue = null;
    if (reset) {
      values[11] = values[52] = 0;
      values[48] = 0.5;
      post({ kind: 'stop', patch: values, seq });
      highlight();
      transport();
      refresh();
    }
  }
  async function play() {
    if (loading || running) {
      stop();
      return;
    }
    if (initialPerformance) {
      const tab = page;
      selectTake(clip);
      page = tab;
      refresh();
    }
    stop();
    const token = seq;
    loading = true;
    transport();
    try {
      await enable();
      if (seq !== token) return;
      let ref;
      try {
        ref = await reference(clip);
      } catch (e) {
        if (seq !== token) return;
        loading = false;
        transport();
        notice('The recording could not load. Press Play to retry. You can still play the keys.');
        return;
      }
      if (seq !== token) return;
      running = true;
      loading = false;
      post({
        kind: 'play',
        loop,
        src: source,
        ref,
        mg: clip.modelGain,
        rg: clip.refGain,
        edge: clip.edge,
        parts: clip.parts,
        patch: values,
        seq
      });
      transport();
    } catch (e) {
      if (token === seq) soundProblems(e);
    }
  }
  function switchTo(s) {
    source = s;
    post({ kind: 'source', src: s });
    transport();
  }
  function link(text, url, save = false) {
    const a = el('a');
    a.textContent = text;
    a.href = url;
    if (save) a.download = '';
    else {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    return a;
  }
  function wave() {
    let x = $('wave').getContext('2d'),
      n = clip.shape.length;
    x.clearRect(0, 0, 960, 150);
    for (let i = 0; i < n; i++) {
      let f = Math.max(2, (clip.shape[i] * 140) / 255);
      x.fillStyle = '#be9764';
      x.fillRect((i * 960) / n, 75 - f / 2, Math.max(1, 960 / n - 3), f);
    }
  }
  function selectTake(c, rec = true) {
    if (!c) return;
    const resume = running,
      origin = source;
    clip = c;
    $('group').value = c.group;
    options(
      $('clip'),
      clips.filter((x) => x.group === c.group).map((x) => [x.title, x.slug])
    );
    $('clip').value = c.slug;
    $('nr').textContent = 'Take ' + String(1 + clips.indexOf(c)).padStart(2, '0') + ' / ' + clips.length;
    for (const k of ['title', 'kicker', 'story']) $(k).textContent = c[k];
    $('attribution').textContent = c.credit;
    $('links').replaceChildren(
      ...c.links.filter(([, u]) => u.startsWith('https://')).map(([l, u]) => link(l, u))
    );
    const db = (x) => (x >= 1 ? '+' : '') + (20 * Math.log10(x)).toFixed(2) + ' dB';
    $('levels').textContent =
      'The whole takes are matched at ' +
      c.rms.toFixed(1) +
      ' dBFS RMS. Streng ' +
      db(c.modelGain) +
      ' · recording ' +
      db(c.refGain) +
      '. The gains stay fixed when you edit the patch.';
    const bundle = link('MIDI, patch and automation · ZIP', './performances/' + c.slug + '.zip', true);
    bundle.dataset.analyticsCta = 'instrument_take';
    bundle.dataset.analyticsAction = 'download_performance';
    $('files').replaceChildren(bundle);
    $('use').textContent =
      'Load the supplied patch on each part. Play the MIDI at 120 BPM. Use the CSV for direct automation. Timing and effort are reconstructions. Bow pressure was not measured.';
    wave();
    if (rec) {
      recall(c.values, c.title, -2);
      source = origin;
      transport();
      history.replaceState(null, '', '#' + c.slug);
      if (resume) play();
    }
  }
  function advance(d) {
    selectTake(clips[(clips.indexOf(clip) + d + clips.length) % clips.length]);
  }
  const mapKeys = 'awsedftgyhujkolp;',
    mapCodes = [
      'KeyA',
      'KeyW',
      'KeyS',
      'KeyE',
      'KeyD',
      'KeyF',
      'KeyT',
      'KeyG',
      'KeyY',
      'KeyH',
      'KeyU',
      'KeyJ',
      'KeyK',
      'KeyO',
      'KeyL',
      'KeyP',
      'Semicolon'
    ];
  function highlight() {
    const lit = new Set([...active, ...notes.values()]);
    for (const b of $('piano').children) b.classList.toggle('live', lit.has(+b.dataset.note));
  }
  function rebuildPiano() {
    if (autoOct) oct = [48, 48, 60][family()];
    const piano = $('piano'),
      wide = innerWidth >= 620,
      n = wide ? 36 : 24;
    oct = clamp(oct, Math.floor(range()[0] / 12) * 12, Math.floor(range()[1] / 12) * 12);
    let start = Math.max(
      Math.floor(range()[0] / 12) * 12,
      Math.min(oct, Math.ceil((range()[1] - n) / 12) * 12)
    );
    if (start < oct - 12) start = oct - 12;
    const width = 100 / ((n / 12) * 7 + 1);
    piano.replaceChildren();
    let white = 0;
    for (let j = 0; j <= n; j++) {
      let key = start + j,
        black = [1, 3, 6, 8, 10].includes(key % 12),
        b = el('button');
      b.dataset.note = key;
      b.className = 'pkey' + (black ? ' black' : '');
      b.style.left = (white - (black ? 0.31 : 0)) * width + '%';
      b.style.width = width * (black ? 0.62 : 1) + '%';
      if (!black) white++;
      const label = nameOf(key) + ' · MIDI ' + key;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-disabled', String(!inRange(key)));
      if (key % 12 === 0) {
        let s = el('small');
        s.textContent = nameOf(key);
        b.append(s);
      }
      if (key >= oct && key < oct + mapKeys.length) {
        const t = el('b');
        t.textContent = mapKeys[key - oct].toUpperCase();
        b.append(t);
      }
      b.onkeydown = (e) => {
        if (['Space', 'Enter'].includes(e.code) && !e.repeat) {
          e.preventDefault();
          strike('focus', key, +$('velocity').value);
        }
      };
      b.onkeyup = (e) => {
        if (['Space', 'Enter'].includes(e.code)) release('focus');
      };
      b.onblur = () => release('focus');
      piano.append(b);
    }
    $('octave').textContent = nameOf(oct);
    $('minus').disabled = oct - 12 < Math.floor(range()[0] / 12) * 12;
    $('plus').disabled = oct + 12 > range()[1];
    highlight();
  }
  function shift(n) {
    autoOct = false;
    oct += n;
    rebuildPiano();
  }
  function drain() {
    if (!node || ac.state !== 'running' || !gateQueue.length) return;
    const queue = gateQueue;
    gateQueue = [];
    if (queue.length === 1) {
      post(queue[0]);
      return;
    }
    const first = queue[0].at;
    const scale = Math.min(1, 180 / Math.max(1, queue[queue.length - 1].at - first));
    const press = new Map();
    let frame = 0;
    const events = queue.map((q) => {
      frame = Math.max(frame, Math.round((q.at - first) * 48 * scale));
      if (q.vel) press.set(q.note, frame);
      else if (press.has(q.note)) frame = Math.max(frame, press.get(q.note) + 960);
      return [frame, q.vel ? 144 : 128, q.note, q.vel];
    });
    post({ kind: 'intro', events });
  }
  function sendGate(n, v) {
    gateQueue.push({ kind: 'gate', note: n, vel: v, at: performance.now() });
    if (node && ac?.state === 'running') drain();
    else enable().then(drain).catch(soundProblems);
  }
  function release(id) {
    const n = notes.get(id);
    if (n == null) return;
    notes.delete(id);
    if (![...notes.values()].includes(n)) sendGate(n, 0);
    highlight();
    draw();
  }
  function releaseKeys(all = false) {
    for (const id of [...notes.keys()]) if (all || !id.startsWith('midi')) release(id);
    touches.clear();
    keysDown.clear();
  }
  function strike(id, n, v) {
    if (running || loading) stop();
    if (n >= 24 && n <= 32 && raw('keyswitches')) {
      if (n <= 30) {
        artCue = n - 24;
        refresh();
      }
      sendGate(n, v);
      sendGate(n, 0);
      return;
    }
    if (!inRange(n)) return;
    if (notes.get(id) === n) return;
    if (notes.has(id)) release(id);
    notes.set(id, n);
    sendGate(n, v);
    highlight();
    draw();
    if (hand() === 2) hint();
  }
  function finger(e) {
    const b = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-note]'),
      id = 'finger' + e.pointerId;
    if (!b || !inRange(+b.dataset.note)) {
      release(id);
      return;
    }
    const r = b.getBoundingClientRect();
    const vel = Math.round(clamp(47 + (80 * (e.clientY - r.top)) / r.height, 1, 127));
    strike(id, +b.dataset.note, vel);
  }
  function cueKeys() {
    const b = $('cues');
    b.replaceChildren();
    const toggle = el('button');
    toggle.textContent = 'Cue keys';
    flip(toggle, raw('keyswitches'));
    toggle.onclick = () => update('keyswitches', 1 - raw('keyswitches'));
    b.append(toggle);
    if (raw('keyswitches'))
      [...titles, 'Tremolo', 'Re-bow'].forEach((t, i) => {
        const a = el('button');
        a.textContent = nameOf(i + 24) + ' ' + t;
        a.onclick = () => strike('cue', i + 24, 96);
        if (i === 7) a.disabled = hand() === 2 || hand() === 3;
        b.append(a);
      });
    else b.append('Enable the low keys to change strokes from MIDI 24–32.');
  }
  const cc = {
    1: 'mod_wheel',
    5: 'legato_time',
    7: 'volume',
    11: 'expression',
    16: 'bow',
    17: 'bow_lift',
    18: 'bow_tilt',
    19: 'string_choice',
    20: 'speed',
    21: 'vibrato_cc',
    22: 'pressure',
    23: 'bow_texture',
    24: 'mic_close',
    25: 'mic_live',
    26: 'mic_xy',
    27: 'mic_distant',
    33: 'wheel_fine',
    64: 'sustain_pedal',
    73: 'attack',
    74: 'position',
    76: 'vibrato_rate',
    78: 'vibrato_onset',
    80: 'manual_bowing',
    91: 'reverb',
    92: 'tremolo'
  };
  function message(e) {
    const [a, k, y] = e.data,
      ch = a & 15,
      kind = a & 240,
      key = 'midi' + e.currentTarget.id + '/' + ch + '/' + k;
    if (kind === 144 && y) strike(key, k, y);
    else if (kind === 128 || kind === 144) release(key);
    else if (kind === 176 && [120, 123].includes(k)) stop();
    else if (kind === 176 && cc[k]) {
      update(cc[k], y / 127);
      if (k === 64) pedalOwner = y >= 64 ? e.currentTarget : null;
    } else if (kind === 224) update('pitch_wheel', (k + 128 * y) / 16384);
  }
  // A controller can disappear while a note or its pedal is down. Release
  // only its keys, leaving the computer keyboard and other inputs alone.
  const attached = new Set();
  let pedalOwner = null;
  function syncInputs() {
    const next = new Set(midi ? [...midi.inputs.values()].filter((i) => i.state !== 'disconnected') : []);
    for (const i of attached) {
      if (next.has(i)) continue;
      i.onmidimessage = null;
      attached.delete(i);
      const prefix = 'midi' + i.id + '/';
      for (const id of [...notes.keys()]) if (id.startsWith(prefix)) release(id);
      if (pedalOwner === i) {
        pedalOwner = null;
        update('sustain_pedal', 0, false);
      }
    }
    for (const i of next)
      if (!attached.has(i)) {
        attached.add(i);
        i.onmidimessage = message;
      }
    if (midi) notice(attached.size ? 'MIDI input ready.' : 'Connect your MIDI keyboard.');
  }
  async function connect() {
    try {
      if (midi) {
        midi.onstatechange = null;
        midi = null;
        syncInputs();
        flip($('midi'), false);
        return;
      }
      if (!navigator.requestMIDIAccess) throw Error('MIDI unavailable');
      await enable();
      midi = await navigator.requestMIDIAccess({ sysex: false });
      midi.onstatechange = syncInputs;
      syncInputs();
      flip($('midi'), true);
    } catch (e) {
      notice('MIDI input needs browser support and permission. The on-screen keys are available.');
    }
  }
  // Magnify the real playing surface. The keys and transport stay at their
  // normal size, and moving between the two sides never changes a setting.
  function bindPanelZoom() {
    const viewport = $('panelWindow'),
      zoom = $('zoom'),
      left = $('panelLeft'),
      right = $('panelRight');
    const narrow = matchMedia('(max-width:620px)');
    const locate = () => {
      const end = viewport.scrollWidth - viewport.clientWidth;
      left.disabled = viewport.scrollLeft < 1;
      right.disabled = viewport.scrollLeft >= end - 1;
    };
    function size(large) {
      viewport.classList.toggle('enlarged', large);
      left.hidden = right.hidden = !large;
      flip(zoom, large);
      zoom.textContent = large ? 'Fit' : 'Zoom';
      viewport.scrollLeft = large && page > 0 ? viewport.scrollWidth : 0;
      locate();
    }
    zoom.onclick = () => size(!viewport.classList.contains('enlarged'));
    left.onclick = () => {
      viewport.scrollLeft = 0;
      locate();
    };
    right.onclick = () => {
      viewport.scrollLeft = viewport.scrollWidth;
      locate();
    };
    viewport.addEventListener('scroll', locate, { passive: true });
    narrow.addEventListener('change', () => size(false));
    window.addEventListener('resize', locate);
  }
  function bind() {
    bindPanelZoom();
    for (const [k, n] of [
      ['expression', 'Pedal · CC11'],
      ['vibrato_cc', 'Vibrato · CC21']
    ]) {
      const label = el('label'),
        knob = el('input'),
        out = el('output');
      knob.type = 'range';
      knob.min = 0;
      knob.max = 127;
      knob.dataset.name = k;
      knob.oninput = () => update(k, +knob.value / 127);
      label.append(n, knob, out);
      $('lanes').append(label);
    }
    const cues = el('div');
    cues.id = 'cues';
    cues.className = 'cues';
    $('lanes').append(cues);
    $('minus').onclick = () => shift(-12);
    $('plus').onclick = () => shift(12);
    $('velocity').oninput = (e) => ($('vel').textContent = e.target.value);
    $('pedal').onclick = () => update('sustain_pedal', 1 - raw('sustain_pedal'));
    $('midi').onclick = connect;
    $('quiet').onclick = () => stop();
    $('side').onclick = () => {
      back = !back;
      refresh();
    };
    $('fold').onclick = () => {
      fold = !fold;
      refresh();
    };
    $('localFile').onchange = (e) => openPatch(e.target.files[0]);
    $('open').onclick = () => $('localFile').click();
    $('attributions').onclick = () => $('credits').showModal();
    $('close-credits').onclick = () => $('credits').close();
    $('patch').onchange = (e) => loadPatch(+e.target.value);
    $('save').onclick = savePatch;
    $('restart').onclick = () => recall(initial, name, program);
    $('play').onclick = play;
    $('prev').onclick = () => advance(-1);
    $('next').onclick = () => advance(1);
    $('repeat').onclick = () => {
      loop = !loop;
      post({ kind: 'loop', on: loop });
      transport();
    };
    $('model').onclick = () => switchTo(0);
    $('real').onclick = () => switchTo(1);
    $('restore').onclick = () => selectTake(clip);
    $('how').onclick = () => $('guide').showModal();
    $('close').onclick = () => $('guide').close();
    options(
      $('group'),
      [...new Set(clips.map((c) => c.group))].map((x) => [x, x])
    );
    $('group').onchange = (e) => selectTake(clips.find((c) => c.group === e.target.value));
    $('clip').onchange = (e) => selectTake(clips.find((c) => c.slug === e.target.value));
    $('word').onclick = (e) => {
      e.preventDefault();
      scrollTo(0, 0);
    };
    let p = $('piano');
    p.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      p.setPointerCapture(e.pointerId);
      finger(e);
      touches.set(e.pointerId, true);
    };
    p.onpointermove = (e) => {
      if (touches.has(e.pointerId)) finger(e);
    };
    p.onlostpointercapture = (e) => {
      touches.delete(e.pointerId);
      release('finger' + e.pointerId);
    };
    window.addEventListener('keydown', (e) => {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.defaultPrevented ||
        e.repeat ||
        $('guide').open ||
        $('credits').open
      )
        return;
      if (e.code === 'Escape') {
        stop();
        return;
      }
      if (e.target.matches('select,input,textarea') && e.code !== 'Space') return;
      const i = mapCodes.indexOf(e.code);
      if (i >= 0) {
        e.preventDefault();
        keysDown.add(e.code);
        strike(e.code, oct + i, +$('velocity').value);
      }
      if (e.code === 'KeyR') {
        e.preventDefault();
        switchTo(1 - source);
      }
      if (e.code === 'Space' && !e.target.matches('button:focus-visible,summary,select')) {
        e.preventDefault();
        play();
      }
      if (e.code === 'KeyZ' && !$('minus').disabled) shift(-12);
      if (e.code === 'KeyX' && !$('plus').disabled) shift(12);
    });
    window.addEventListener('keyup', (e) => {
      keysDown.delete(e.code);
      release(e.code);
    });
    window.addEventListener('blur', () => releaseKeys());
    window.addEventListener('resize', rebuildPiano);
    window.addEventListener('hashchange', () =>
      selectTake(clips.find((c) => c.slug === location.hash.slice(1)))
    );
  }
  bind();
  const request = clips.find((c) => c.slug === location.hash.slice(1));
  if (request) selectTake(request);
  else {
    selectTake(clips[0], false);
    loadPatch(0);
    initialPerformance = true;
    performanceText();
  }
  $('retry').onclick = () => {
    $('retry').hidden = true;
    $('msg').hidden = true;
    delete $('rackbox').dataset.failed;
    draw();
  };
  draw();
})();
