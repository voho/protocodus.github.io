// @ts-check
/* Protocodus — just enough JavaScript.
   Mobile navigation, active section links and a quiet studio background. */

(() => {
  'use strict';

  const root = document.documentElement;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Enable the mobile drawer only after its script is available.
  root.classList.add('js');

  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  // ===========================================================================
  // Direct downloads: a [data-os-download] link points at every platform's
  // release page, and on a desktop we know it becomes that system's installer.
  // Phones and anything unrecognised keep the release page.
  // ===========================================================================
  const downloads = document.querySelectorAll('a[data-os-download]');
  const nav = window.navigator;
  if (downloads.length && nav) {
    const platform = (nav.userAgentData?.platform || nav.platform || '').toLowerCase();
    const agent = (nav.userAgent || '').toLowerCase();
    // iPads report themselves as Macs with touch; Chromebooks report Linux with CrOS.
    const mobile = /android|iphone|ipad|ipod|\bcros\b/.test(agent) || (nav.maxTouchPoints > 1 && platform.startsWith('mac'));
    const os = mobile ? null
      : platform.startsWith('mac') ? ['samplibro-macos.dmg', 'macOS']
      : platform.startsWith('win') ? ['samplibro-windows-setup.exe', 'Windows']
      : platform.includes('linux') ? ['samplibro-linux.AppImage', 'Linux']
      : null;
    if (os) {
      for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (downloads)) {
        link.href = link.href.replace(/\/releases\/latest\/?$/, `/releases/latest/download/${os[0]}`);
        const label = link.querySelector('span');
        if (label) label.textContent = `Download for ${os[1]}`;
      }
    }
  }

  // ===========================================================================
  // Mobile menu
  // ===========================================================================
  const toggle = /** @type {HTMLElement | null} */ (document.querySelector('.menu-toggle'));
  const menu = document.getElementById('mobile-menu') || document.getElementById('spine-menu');

  if (toggle && menu) {
    const links = /** @type {HTMLAnchorElement[]} */ ([...menu.querySelectorAll('a[href]')]);
    const setMenu = (open) => {
      const hadFocus = !open && menu.contains(document.activeElement);
      menu.hidden = !open;
      root.style.overflow = open ? 'hidden' : '';
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      if (open) (links[0] || toggle).focus();
      else if (hadFocus) toggle.focus();
    };

    toggle.addEventListener('click', () => setMenu(menu.hidden));
    links.forEach((link) => {
      link.addEventListener('click', () => {
        setMenu(false);
        const href = link.getAttribute('href') || '';
        const target = href.startsWith('#') && document.getElementById(href.slice(1));
        if (target) {
          if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (menu.hidden) return;
      if (e.key === 'Escape') {
        setMenu(false);
        toggle.focus();
      } else if (e.key === 'Tab') {
        const controls = [toggle, ...links];
        const current = controls.indexOf(/** @type {HTMLElement} */ (document.activeElement));
        const next = current === -1
          ? (e.shiftKey ? controls.length - 1 : 0)
          : (current + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
        e.preventDefault();
        controls[next].focus();
      }
    });

    window.matchMedia('(max-width: 880px)').addEventListener('change', ({ matches }) => {
      if (matches || menu.hidden) return;
      const hadFocus = menu.contains(document.activeElement) || document.activeElement === toggle;
      setMenu(false);
      if (hadFocus) /** @type {HTMLElement | null} */ (document.querySelector('.nav-link'))?.focus();
    });
  }

  // ===========================================================================
  // Navigation active spy
  // ===========================================================================
  const navLinks = [...document.querySelectorAll('.nav-link, .mobile-link, .index-link')];
  // Only same-page anchors can be spied on; a cross-page href would be an
  // invalid selector and take the whole script down with it
  const sections = navLinks
    .map((link) => {
      const href = link.getAttribute('href') || '';
      if (href.length < 2 || href[0] !== '#') return null;
      return { link, section: document.getElementById(href.slice(1)), on: false };
    })
    .filter((entry) => entry && entry.section);

  if (sections.length && 'IntersectionObserver' in window) {
    const bySection = new Map();
    for (const entry of sections) {
      let group = bySection.get(entry.section);
      if (!group) {
        group = [];
        bySection.set(entry.section, group);
      }
      group.push(entry);
    }
    const uniqueSections = [...bySection.keys()];
    let spy;
    let lastHeight = 0;
    let resizePending = false;
    const watchSections = () => {
      resizePending = false;
      if (window.innerHeight === lastHeight && spy) return;
      lastHeight = window.innerHeight;
      if (spy) spy.disconnect();
      spy = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          const matching = bySection.get(entry.target);
          if (matching) matching.forEach((m) => { m.on = entry.isIntersecting; });
        });

        const active = sections.find((s) => s.on);
        const activeHref = active?.link.getAttribute('href');
        navLinks.forEach((link) => {
          const current = activeHref !== undefined && link.getAttribute('href') === activeHref;
          link.classList.toggle('current', current);
          if (current) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        });
      }, {
        // Percentage root margins use viewport width, even on the vertical axis.
        rootMargin: `-${window.innerHeight * 0.2}px 0px -${window.innerHeight * 0.6}px 0px`,
      });
      uniqueSections.forEach((section) => spy.observe(section));
    };
    watchSections();
    window.addEventListener('resize', () => {
      if (resizePending) return;
      resizePending = true;
      requestAnimationFrame(watchSections);
    }, { passive: true });
  }

  // ===========================================================================
  // Conway's Life QuadLife Matrix Canvas Animation
  // ===========================================================================
  const CELL = 21;         // lattice spacing, px
  const CUR_W = 8;         // a cursor's width
  const CUR_H = 13;        // and its height — 8:13 is the golden rectangle
  const GEN_MS = 610;      // one generation
  const DENSITY = 0.13;    // share of cells alive at seed
  const ALIVE_A = 0.22;    // alpha of a settled cell
  const BORN_A = 0.45;     // brightness pop on newborn cell
  const GLIDER_EVERY = 34; // generations
  const DPR_CAP = 2;

  const GLOW_PASSES = 2;   // stamped twice, for a denser bloom
  const DRIFT_PX = 8;      // ambient wander of the whole lattice
  const PARALLAX_PX = 14;  // how far the field leans towards the pointer
  const EASE_TO_POINTER = 0.055;

  const BREATH = 0.089;    // share of the pitch, either way
  const BREATH_MS = 17711; // a full inhale and exhale

  const SPECIES = [
    { shape: (g, w, h) => g.fillRect(0, 0, w, h),
      shade: -0.52, blur: 13, scale: 0.8, depth: 0.5, alpha: 0.55 },
    { shape: (g, w, h) => { g.lineWidth = 1.5; g.strokeRect(0.75, 0.75, w - 1.5, h - 1.5); },
      shade: -0.2, blur: 8, scale: 0.9, depth: 0.8, alpha: 1 },
    { shape: (g, w, h) => g.fillRect(0, h - 2.5, w, 2.5),
      shade: 0.08, blur: 5, scale: 1.1, depth: 1, alpha: 1 },
    { shape: (g, w, h) => g.fillRect(0, 0, 2, h),
      shade: 0.3, blur: 2, scale: 1.3, depth: 1.3, alpha: 1 },
  ];

  const NEWBORN_SHADE = 0.55;
  const NEWBORN_BLUR = 5;

  const SPONTANEOUS = 0.00013;
  const MUTATION = 0.034;

  const GLIDER = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]];

  const SURVIVOR = 0;
  const DYING = 1;
  const NEWBORN = 2;

  const readToken = (name) => {
    const raw = getComputedStyle(root).getPropertyValue(name).trim();
    if (!raw || !raw.startsWith('#')) return null;
    return [1, 3, 5].map((i) => parseInt(raw.slice(i, i + 2), 16));
  };

  const shade = (rgb, t) => rgb.map((c) => Math.round(
    t >= 0 ? c + (255 - c) * t : c * (1 + t)
  ));

  class Life {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'life';
      this.canvas.setAttribute('aria-hidden', 'true');
      this.ctx = this.canvas.getContext('2d');
      if (!this.ctx) return;
      document.body.prepend(this.canvas);

      this.mint = readToken('--mint') || readToken('--teal') || [135, 215, 190];

      this.sprites = [];
      this.gen = 0;
      this.last = 0;
      this.recent = [];
      this.running = false;
      this.inView = true;
      this.tally = [0, 0, 0, 0, 0];
      // 3 states x 4 species reusable coordinate lists (x, y pairs stored as flat cell indices).
      this.buckets = Array.from({ length: 3 * SPECIES.length }, () => []);

      // -1..1 from the centre of the viewport; leanX/Y chase it, one frame at
      // a time, so the field arrives late and settles rather than tracking
      this.pointerX = 0;
      this.pointerY = 0;
      this.leanX = 0;
      this.leanY = 0;

      this.frame = this.frame.bind(this);
      this.wake = this.wake.bind(this);

      if (window.matchMedia('(pointer: fine)').matches) {
        // Recording only — the value is read once per frame in draw()
        window.addEventListener('pointermove', (e) => {
          if (!window.innerWidth || !window.innerHeight) return;
          this.pointerX = (e.clientX / window.innerWidth) * 2 - 1;
          this.pointerY = (e.clientY / window.innerHeight) * 2 - 1;
        }, { passive: true });
      }

      new ResizeObserver(() => this.resize()).observe(this.canvas);
      if ('IntersectionObserver' in window) {
        new IntersectionObserver((entries) => {
          this.inView = entries[entries.length - 1]?.isIntersecting !== false;
          if (this.inView) this.wake();
        }).observe(this.canvas);
      }
      document.addEventListener('visibilitychange', this.wake);

      this.resize();
      this.wake();
    }

    resize() {
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (!w || !h) return;

      const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
      this.buildSprites(dpr);
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);

      // Assigning canvas.width clears the bitmap and resets the context even
      // when the value is unchanged, so only touch it when it really moved
      if (bw !== this.canvas.width || bh !== this.canvas.height) {
        this.canvas.width = bw;
        this.canvas.height = bh;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      this.w = w;
      this.h = h;

      // Sized for the tightest the lattice ever breathes, with two spare rows
      // and columns each way, so neither the breath nor the drift nor the
      // parallax can ever pull it off its own edge
      const tightest = CELL * (1 - BREATH);
      const cols = Math.ceil(w / tightest) + 4;
      const rows = Math.ceil(h / tightest) + 4;
      if (cols === this.cols && rows === this.rows) return;

      this.cols = cols;
      this.rows = rows;
      this.cur = new Uint8Array(cols * rows);
      // 0 is dead; 1-4 name the species a live cell belongs to
      this.kind = new Uint8Array(cols * rows);
      for (let i = 0; i < this.cur.length; i++) {
        if (Math.random() >= DENSITY) continue;
        this.cur[i] = 1;
        this.kind[i] = this.randomSpecies();
      }
      this.prev = this.cur.slice();
      this.prevKind = this.kind.slice();
      this.next = new Uint8Array(cols * rows);
      this.nextKind = new Uint8Array(cols * rows);
      this.recent = [];
      this.rebuildBuckets();
    }

    // Each cursor is rasterised once, bloom included, and stamped from then
    // on — an image blit per cell rather than a shape and a blur a few
    // hundred times a frame. Rebuilt only when the device pixel ratio moves.
    buildSprites(dpr) {
      if (this.spriteDpr === dpr) return;
      this.spriteDpr = dpr;

      // Room for the largest cursor plus the widest halo, on every side
      const widest = Math.max(...SPECIES.map((s) => s.blur), NEWBORN_BLUR);
      const box = Math.ceil(CUR_H * 1.2 + widest * 4);

      const draw = ({ shape, rgb, blur, scale }) => {
        const c = document.createElement('canvas');
        c.width = c.height = Math.ceil(box * dpr);
        const g = c.getContext('2d');
        g.scale(dpr, dpr);

        const w = CUR_W * scale;
        const h = CUR_H * scale;
        const css = `rgb(${rgb.join()})`;
        g.fillStyle = css;
        g.strokeStyle = css;

        // The blur is rasterised into the sprite, so a cell still costs one
        // drawImage at runtime rather than a second blurred pass — which is
        // what makes per-species depth of field free
        g.shadowColor = css;
        g.shadowBlur = blur;
        g.translate((box - w) / 2, (box - h) / 2);
        for (let i = 0; i < GLOW_PASSES; i++) shape(g, w, h);

        g.shadowBlur = 0;
        shape(g, w, h);
        return c;
      };

      this.box = box;
      this.sprites = SPECIES.map((s) => draw({ ...s, rgb: shade(this.mint, s.shade) }));
      // A newborn is the block cursor at its brightest, a touch oversized
      this.newbornSprite = draw({
        shape: SPECIES[0].shape,
        rgb: shade(this.mint, NEWBORN_SHADE),
        blur: NEWBORN_BLUR,
        scale: 1.15,
      });
    }

    // Counts live neighbours, and fills `tally` with how many of each species
    // they were — the caller reuses one array so this allocates nothing.
    neighbours(x, y, tally) {
      const { cols, rows, cur, kind } = this;
      let n = 0;
      tally[1] = tally[2] = tally[3] = tally[4] = 0;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const j = ((y + dy + rows) % rows) * cols + (x + dx + cols) % cols;
          if (!cur[j]) continue;
          n += 1;
          tally[kind[j]] += 1;
        }
      }
      return n;
    }

    randomSpecies() {
      return 1 + Math.floor(Math.random() * SPECIES.length);
    }

    // QuadLife's inheritance: a newborn joins whichever of its three parents
    // is in the majority, and where all three differ it becomes the fourth
    // species — the only way a species that has died out can come back.
    inherit(tally) {
      let majority = 0;
      let missing = 0;
      let distinct = 0;

      for (let s = 1; s <= SPECIES.length; s++) {
        if (tally[s] === 0) missing = s;
        else distinct += 1;
        if (tally[s] >= 2) majority = s;
      }
      if (majority) return majority;
      return distinct === 3 ? missing : 1;
    }

    rebuildBuckets() {
      const { cols, rows, cur, prev, kind, prevKind, buckets } = this;
      const speciesCount = SPECIES.length;
      for (let b = 0; b < buckets.length; b++) buckets[b].length = 0;
      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        for (let x = 0; x < cols; x++) {
          const i = rowOff + x;
          const from = prev[i];
          const to = cur[i];
          if (!from && !to) continue;
          const state = from ? (to ? SURVIVOR : DYING) : NEWBORN;
          const species = state === DYING ? prevKind[i] : kind[i];
          if (species >= 1 && species <= speciesCount) {
            buckets[state * speciesCount + species - 1].push(x, y);
          }
        }
      }
    }

    step() {
      const { cols, rows, cur, kind, next, nextKind, tally } = this;

      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        for (let x = 0; x < cols; x++) {
          const i = rowOff + x;
          const n = this.neighbours(x, y, tally);

          if (cur[i]) {
            // Survivors keep their species; Conway decides whether they live
            const lives = n === 2 || n === 3;
            next[i] = lives ? 1 : 0;
            nextKind[i] = lives ? kind[i] : 0;
          } else if (n === 3) {
            next[i] = 1;
            // A newborn usually inherits, but occasionally arrives its own kind
            nextKind[i] = Math.random() < MUTATION
              ? this.randomSpecies()
              : this.inherit(tally);
          } else if (Math.random() < SPONTANEOUS) {
            // Nothing in Conway makes this happen; it is the grit that keeps
            // the board from reaching a state it has been in before
            next[i] = 1;
            nextKind[i] = this.randomSpecies();
          } else {
            next[i] = 0;
            nextKind[i] = 0;
          }
        }
      }

      // Rotate pre-allocated double buffers to avoid per-generation typed-array GC.
      const recycled = this.prev;
      const recycledKind = this.prevKind;
      this.prev = cur;
      this.prevKind = kind;
      this.cur = next;
      this.kind = nextKind;
      this.next = recycled;
      this.nextKind = recycledKind;
      this.gen += 1;

      const stalled = this.record();
      if (stalled || this.gen % GLIDER_EVERY === 0) this.addGlider();
      this.rebuildBuckets();
    }

    // Still lifes repeat immediately, blinkers every other generation; a short
    // window of recent states catches both without keeping the whole history.
    // Recorded every generation so the window never gains a hole.
    record() {
      let hash = 2166136261;
      for (let i = 0; i < this.cur.length; i++) {
        hash = Math.imul(hash ^ this.cur[i], 16777619) >>> 0;
      }
      const seen = this.recent.includes(hash);
      this.recent.push(hash);
      if (this.recent.length > 4) this.recent.shift();
      return seen;
    }

    addGlider() {
      const { cols, rows, cur, kind } = this;
      const ox = Math.floor(Math.random() * cols);
      const oy = Math.floor(Math.random() * rows);
      const flipX = Math.random() < 0.5;
      const flipY = Math.random() < 0.5;
      const species = this.randomSpecies();

      GLIDER.forEach(([gx, gy]) => {
        const x = (ox + (flipX ? 2 - gx : gx)) % cols;
        const y = (oy + (flipY ? 2 - gy : gy)) % rows;
        cur[y * cols + x] = 1;
        kind[y * cols + x] = species;
      });
    }

    // Each generation bins active/transitioning cells into 12 coordinate lists
    // in step(), so paint() only touches live cells instead of rescanning the
    // whole lattice twelve times per frame.
    paint(state, species) {
      const { ctx, box, pitch, originX, originY, buckets } = this;
      const sprite = state === NEWBORN ? this.newbornSprite : this.sprites[species - 1];
      if (!sprite) return;
      const coords = buckets[state * SPECIES.length + species - 1];
      if (!coords.length) return;
      const half = box / 2;

      for (let j = 0; j < coords.length; j += 2) {
        ctx.drawImage(sprite, originX + coords[j] * pitch - half, originY + coords[j + 1] * pitch - half, box, box);
      }
    }

    draw(now) {
      const { ctx, w, h } = this;

      // The crossfade spans the whole generation, so a cell is always either
      // arriving or leaving and the field never holds a frame
      const t = Math.min((now - this.last) / GEN_MS, 1);
      const ease = t * t * (3 - 2 * t);

      // Two slow sines the eye cannot lock onto, plus a lean towards the
      // pointer that lags behind it — together they read as depth, not motion
      const s = now / 1000;
      this.leanX += (this.pointerX - this.leanX) * EASE_TO_POINTER;
      this.leanY += (this.pointerY - this.leanY) * EASE_TO_POINTER;
      const dx = Math.sin(s * 0.11) * DRIFT_PX + this.leanX * PARALLAX_PX;
      const dy = Math.cos(s * 0.083) * DRIFT_PX + this.leanY * PARALLAX_PX;

      // Breathing opens the pitch about the middle of the viewport, so the field
      // expands into its own margins rather than sliding out of one corner
      this.pitch = CELL * (1 + Math.sin((now / BREATH_MS) * Math.PI * 2) * BREATH);
      this.originX = (w - (this.cols - 1) * this.pitch) / 2;
      this.originY = (h - (this.rows - 1) * this.pitch) / 2;

      // The newborn mark fades in brighter than the rest, then hands over to
      // the cell's own species on the next generation
      const spark = 1 - ease;
      const bornAlpha = ease * ALIVE_A * (1 + spark * BORN_A);

      ctx.clearRect(0, 0, w, h);

      // Each species moves by its own share of the offset, so the near ones
      // swing past the far ones as the field leans — the parallax is what
      // turns four shades into four distances
      for (let s = 0; s < SPECIES.length; s++) {
        ctx.save();
        ctx.translate(dx * SPECIES[s].depth, dy * SPECIES[s].depth);

        // The solid block is the only shape that needs thinning; a newborn
        // keeps full brightness whatever it is about to settle into
        const settled = ALIVE_A * SPECIES[s].alpha;

        ctx.globalAlpha = settled;
        this.paint(SURVIVOR, s + 1);

        if (spark > 0) {
          ctx.globalAlpha = spark * settled;
          this.paint(DYING, s + 1);
        }

        if (bornAlpha > 0) {
          ctx.globalAlpha = bornAlpha;
          this.paint(NEWBORN, s + 1);
        }

        ctx.restore();
      }

      ctx.globalAlpha = 1;
    }

    frame(now) {
      if (document.hidden || !this.inView || !this.cur) {
        this.running = false;
        return;
      }
      if (!this.last) this.last = now;
      if (this.cur && now - this.last >= GEN_MS) {
        this.step();
        this.last = now;
      }
      if (this.cur) this.draw(now);
      requestAnimationFrame(this.frame);
    }

    // The fixed background follows every section; pause while hidden or scrolled off-screen.
    wake() {
      if (this.running || document.hidden || !this.inView) return;
      this.running = true;
      requestAnimationFrame(this.frame);
    }
  }

  if (document.body.classList.contains('studio-page') && !reduced && 'ResizeObserver' in window) {
    // A background decoration has no business on the path to first paint —
    // it allocates a viewport-sized canvas and forces layout to measure it
    const begin = () => new Life();
    if ('requestIdleCallback' in window) requestIdleCallback(begin, { timeout: 2000 });
    else setTimeout(begin, 200);
  }
})();
