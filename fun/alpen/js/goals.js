/* Goals: something to ride for that outlasts a run.

   Three are open at a time, taken from one list in order, and a finished one
   makes room for the next. They count across runs, so a rider who only has
   ten minutes still moves something, and every few of them opens another kit
   to wear. The list goes from what the first hundred metres teach to what a
   good rider will need a good evening for.

   `on` is what main.js reports as it happens. A `sum` goal adds the values
   up; the rest want one single event worth `need`. */

const KEY = 'alpen.goals';
export const OPEN = 3;

export const GOALS = [
  { id: 'gates-5', text: 'Take 5 gates', on: 'gate', need: 5, sum: true },
  { id: 'trick', text: 'Land any trick', on: 'trick', need: 1 },
  { id: 'rail', text: 'Slide along a rail, a box or a log', on: 'rail', need: 1 },
  { id: 'letter', text: 'Pick up a floating letter', on: 'letter', need: 1 },
  { id: 'grab-3', text: 'Land 3 grabs', on: 'grab', need: 3, sum: true },
  { id: 'snowman', text: 'Ride through a snowman', on: 'snowman', need: 1 },
  { id: 'kicker', text: 'Fly off a big-air kicker and land it', on: 'flown', need: 10, once: true },
  { id: 'wall', text: 'Launch off a halfpipe wall and drop back in', on: 'wall', need: 1, once: true },
  { id: 'spin-360', text: 'Land a 360', on: 'spin', need: 360, once: true },
  { id: 'line-5', text: 'Link 5 gates in a row', on: 'line', need: 5 },
  { id: 'rail-150', text: 'Slide 150 m of rail', on: 'railMetres', need: 150, sum: true, unit: 'm' },
  { id: 'flip', text: 'Land a flip', on: 'flip', need: 1, once: true },
  { id: 'escape', text: 'Outrun an avalanche', on: 'escape', need: 1, once: true },
  { id: 'flown-50', text: 'Fly 50 m off a kicker', on: 'flown', need: 50, unit: 'm' },
  { id: 'word', text: 'Collect all five letters of one word', on: 'word', need: 1, once: true },
  { id: 'km-5', text: 'Ride 5 km', on: 'metres', need: 5000, sum: true, unit: 'km' },
  { id: 'rival', text: 'Beat a rival to the arch', on: 'rival', need: 1, once: true },
  { id: 'race', text: 'Finish a daily race', on: 'race', need: 1, once: true },
  { id: 'snowmen-10', text: 'Ride through 10 snowmen', on: 'snowman', need: 10, sum: true },
  { id: 'trap', text: 'Go through a speed trap at 100 km/h', on: 'trap', need: 100, unit: 'km/h' },
  { id: 'session', text: 'Finish a trick session', on: 'session', need: 1, once: true },
  { id: 'cocoa', text: 'Stop at a hut for cocoa', on: 'cocoa', need: 1, once: true },
  { id: 'across', text: 'Boardslide 10 m of rail', on: 'across', need: 10, unit: 'm' },
  { id: 'pops-5', text: 'Pop 5 jumps right on the lip', on: 'pop', need: 5, sum: true },
  { id: 'powder-100', text: 'Ride a 100 m line through the powder', on: 'powder', need: 100, unit: 'm' },
  { id: 'score-10', text: 'Score 10,000 in one run', on: 'score', need: 10000 },
  { id: 'snowmen-row', text: 'Ride through 3 snowmen in a row', on: 'snowmenRow', need: 3 },
  { id: 'gold-snowman', text: 'Ride through a golden snowman', on: 'goldSnowman', need: 1, once: true },
  { id: 'yeti', text: 'Shake off the yeti', on: 'yeti', need: 1, once: true },
  { id: 'groomer', text: 'Jump over the piste groomer', on: 'groomer', need: 1, once: true },
  { id: 'spin-540', text: 'Land a 540', on: 'spin', need: 540, once: true },
  { id: 'speed-150', text: 'Reach 150 km/h', on: 'speed', need: 150, unit: 'km/h' },
  { id: 'trap-150', text: 'Go through a speed trap at 150 km/h', on: 'trap', need: 150, unit: 'km/h' },
  { id: 'days-3', text: 'Finish a daily race or trick session 3 days in a row', on: 'days', need: 3 },
  { id: 'kinds-4', text: 'Land 4 different grabs in one run', on: 'grabKinds', need: 4 },
  { id: 'rails-10', text: 'Slide 10 rails from end to end', on: 'wholeRail', need: 10, sum: true },
  { id: 'walls-3', text: 'Hit 3 walls in one halfpipe', on: 'wall', need: 3 },
  { id: 'nerve', text: 'Escape with an avalanche within 15 m', on: 'nerve', need: 1, once: true },
  { id: 'line-15', text: 'Link 15 gates in a row', on: 'line', need: 15 },
  { id: 'cork', text: 'Land a cork, a rodeo or a misty', on: 'cork', need: 1, once: true },
  { id: 'flown-80', text: 'Fly 80 m off a kicker', on: 'flown', need: 80, unit: 'm' },
  { id: 'combo-8', text: 'Reach a ×8 multiplier', on: 'combo', need: 8 },
  { id: 'medal', text: 'Win a medal in a daily race', on: 'medal', need: 1, once: true },
  { id: 'session-medal', text: 'Win a medal in a trick session', on: 'sessionMedal', need: 1, once: true },
  { id: 'km-25', text: 'Ride 25 km', on: 'metres', need: 25000, sum: true, unit: 'km' },
  { id: 'rival-5', text: 'Beat 5 rivals', on: 'rival', need: 5, sum: true },
  { id: 'words-5', text: 'Collect 5 whole words', on: 'word', need: 5, sum: true },
  { id: 'powder-400', text: 'Ride a 400 m line through the powder', on: 'powder', need: 400, unit: 'm' },
  { id: 'railspin', text: 'Spin off a rail', on: 'railSpin', need: 1, once: true },
  { id: 'spin-900', text: 'Land a 900', on: 'spin', need: 900, once: true },
  { id: 'gold', text: 'Win gold in a daily race', on: 'gold', need: 1, once: true },
  { id: 'escape-5', text: 'Outrun 5 avalanches', on: 'escape', need: 5, sum: true },
  { id: 'score-100', text: 'Score 100,000 in one run', on: 'score', need: 100000 },
];

/* What the rider wears. The rig's materials tell lacquer from cloth by how
   green a colour is (see riderModel.js), so a shell keeps its green low and a
   trim keeps it high. */
export const KITS = [
  { id: 'signal', name: 'Signal', after: 0 },
  { id: 'glacier', name: 'Glacier', after: 3,
    shell: '#1569c4', shellDark: '#0d4488', trim: '#ffd23f', trouser: '#20242c' },
  { id: 'ember', name: 'Ember', after: 6,
    shell: '#b3122d', shellDark: '#7c0a1d', trim: '#ffe7c2', trouser: '#2b2023' },
  { id: 'pine', name: 'Pine', after: 10,
    shell: '#1d6b45', shellDark: '#114a2f', trim: '#ffcf4d', trouser: '#3a2d22' },
  { id: 'orchid', name: 'Orchid', after: 14,
    shell: '#a5278f', shellDark: '#731863', trim: '#7dfce0', trouser: '#1d1b33' },
  { id: 'midnight', name: 'Midnight', after: 19,
    shell: '#1a1d29', shellDark: '#0f111a', trim: '#5dffb0', trouser: '#12141c' },
  { id: 'summit', name: 'Summit', after: 25,
    shell: '#b8791a', shellDark: '#855408', trim: '#ffffff', trouser: '#1c1f26' },
];

/* What the rider stands on. Each trades one thing for another, as factors on
   the rider's own numbers (see BOARD in rider.js); `deck` tints the
   top-sheet. The daily race is ridden on the first by everybody. */
export const BOARDS = [
  { id: 'all', name: 'All-round', after: 0, says: 'At home everywhere' },
  { id: 'carver', name: 'Carver', after: 2, says: 'Bites harder and runs faster on the piste; bogs down in powder',
    deck: '#e8332a', grip: 1.16, speed: 1.06, deep: 0.92, sink: 1.35, spin: 0.86 },
  { id: 'powder', name: 'Powder', after: 5, says: 'Floats through deep snow; looser on the piste',
    deck: '#2f7de0', grip: 0.90, deep: 1.22, sink: 0.45, spin: 0.94 },
  { id: 'park', name: 'Park', after: 8, says: 'Jumps higher and spins faster; slower flat out',
    deck: '#8bd02c', speed: 0.94, pop: 1.13, spin: 1.2 },
];

const byId = new Map(GOALS.map((g) => [g.id, g]));

/* The rules and the save, with nothing drawn. `storage` is localStorage, or
   nothing at all where the browser refuses it: goals then last for the visit. */
export function createGoals(storage = null) {
  const done = new Set();
  const progress = {};
  let kit = KITS[0].id;
  let board = BOARDS[0].id;
  let dirty = false;

  try {
    const saved = JSON.parse(storage?.getItem(KEY) || 'null');
    for (const id of saved?.done || []) if (byId.has(id)) done.add(id);
    for (const [id, v] of Object.entries(saved?.progress || {})) {
      if (byId.has(id) && Number.isFinite(v) && v > 0) progress[id] = v;
    }
    if (KITS.some((k) => k.id === saved?.kit && k.after <= done.size)) kit = saved.kit;
    if (BOARDS.some((b) => b.id === saved?.board && b.after <= done.size)) board = saved.board;
  } catch { /* an unreadable save is an empty one */ }

  const open = () => GOALS.filter((g) => !done.has(g.id)).slice(0, OPEN);

  /* Something happened. Returns the goals it finished. */
  function report(on, value = 1) {
    let finished = null;
    for (const g of open()) {
      if (g.on !== on) continue;
      const had = progress[g.id] || 0;
      const now = Math.min(g.need, g.sum ? had + value : Math.max(had, value));
      if (now <= had) continue;
      progress[g.id] = now;
      dirty = true;
      if (now < g.need) continue;
      delete progress[g.id];
      done.add(g.id);
      (finished ||= []).push(g);
    }
    return finished;
  }

  function save() {
    if (!dirty || !storage) return;
    try {
      storage.setItem(KEY, JSON.stringify({ done: [...done], progress, kit, board }));
      dirty = false;
    } catch { /* kept for the next attempt */ }
  }

  function wear(id) {
    const next = KITS.find((k) => k.id === id);
    if (!next || next.after > done.size) return false;
    kit = id;
    dirty = true;
    save();
    return true;
  }

  function ride(id) {
    const next = BOARDS.find((b) => b.id === id);
    if (!next || next.after > done.size) return false;
    board = id;
    dirty = true;
    save();
    return true;
  }

  return {
    open, report, save, wear, ride,
    progress: (g) => progress[g.id] || 0,
    get count() { return done.size; },
    get kit() { return KITS.find((k) => k.id === kit); },
    get board() { return BOARDS.find((b) => b.id === board); },
    unlocked: () => KITS.filter((k) => k.after <= done.size),
  };
}

const fmt = new Intl.NumberFormat('en-US');

/* "120 / 150 m", or nothing for a goal that is simply done or not. */
export function progressText(g, value) {
  if (g.once || g.need === 1) return '';
  if (g.unit === 'km') return `${(value / 1000).toFixed(1)} / ${g.need / 1000} km`;
  return `${fmt.format(Math.floor(value))} / ${fmt.format(g.need)}${g.unit ? ` ${g.unit}` : ''}`;
}

/* The list on the title and pause screens, with the kits and the boards under
   it. No `onRide`, no choice of board. */
export function createGoalsPanel(root, goals, onWear, onRide) {
  root.innerHTML = `
    <p class="goals-head"><span>Goals</span><span data-goals-count></span></p>
    <ul data-goals-list></ul>
    <div class="kits" role="group" aria-label="Outfit" data-kits></div>
    <div class="boards" role="group" aria-label="Board" data-boards></div>
    <p class="board-says" data-board-says></p>`;
  const count = root.querySelector('[data-goals-count]');
  const list = root.querySelector('[data-goals-list]');
  const kits = root.querySelector('[data-kits]');
  for (const k of KITS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.kit = k.id;
    b.style.setProperty('--shell', k.shell || '#ff4d12');
    b.style.setProperty('--trim', k.trim || '#00d4ff');
    b.addEventListener('click', () => { if (goals.wear(k.id)) { onWear(goals.kit); refresh(); } });
    kits.append(b);
  }
  const boards = root.querySelector('[data-boards]');
  const says = root.querySelector('[data-board-says]');
  for (const { id, name } of onRide ? BOARDS : []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.board = id;
    b.textContent = name;
    b.addEventListener('click', () => { if (goals.ride(id)) { onRide(goals.board); refresh(); } });
    boards.append(b);
  }
  // The curtain starts the ride on any click or key that reaches it
  root.addEventListener('click', (e) => { if (e.target.closest('button')) e.stopPropagation(); });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
  });

  function refresh() {
    count.textContent = `${goals.count} / ${GOALS.length}`;
    const open = goals.open();
    list.replaceChildren(...open.map((g) => {
      const li = document.createElement('li');
      const value = goals.progress(g);
      const text = document.createElement('span');
      text.textContent = g.text;
      const left = document.createElement('span');
      left.textContent = progressText(g, value);
      const bar = document.createElement('i');
      bar.className = 'meter';
      bar.innerHTML = '<i></i>';
      bar.firstChild.style.transform = `scaleX(${value / g.need})`;
      li.append(text, left, bar);
      return li;
    }));
    if (!open.length) {
      const li = document.createElement('li');
      li.textContent = 'All done. The mountain is yours.';
      list.append(li);
    }
    for (const b of kits.children) {
      const k = KITS.find((x) => x.id === b.dataset.kit);
      const locked = k.after > goals.count;
      b.disabled = locked;
      b.setAttribute('aria-pressed', String(k.id === goals.kit.id));
      b.title = locked ? `${k.name}: finish ${k.after} goals` : k.name;
      b.setAttribute('aria-label', b.title);
    }
    for (const b of boards.children) {
      const board = BOARDS.find((x) => x.id === b.dataset.board);
      const locked = board.after > goals.count;
      b.disabled = locked;
      b.setAttribute('aria-pressed', String(board.id === goals.board.id));
      b.title = locked ? `${board.name} board: finish ${board.after} goals` : board.says;
      b.setAttribute('aria-label', locked ? b.title : `${board.name} board: ${board.says}`);
    }
    if (onRide) says.textContent = goals.board.says;
    root.dataset.started = String(goals.count > 0);
  }
  refresh();
  return { refresh };
}
