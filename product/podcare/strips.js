// A strip is one playable sound: a play button, a name and a spectrogram print that shows the
// position and takes you anywhere you click.
import { analyse, drawPrint } from './print.js';
import { formatTime } from './player.js';

const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-play" d="M4 2.2v11.6L13.6 8z"/><path class="i-pause" d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';

export class Strips {
  constructor(player) {
    this.player = player;
    this.strips = new Map();
    this.resize = new ResizeObserver((entries) => {
      for (const { target } of entries) this._draw(this.strips.get(target.dataset.key));
    });
  }

  /**
   * Fills `host` with a strip. `span` is how many seconds the full width stands for, so that
   * strips under each other line up; leave it out to fill the width.
   */
  mount(host, { key, label, note = '', ink, span, actions = [], prepare }) {
    this.unmount(key);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'strip-play';
    button.innerHTML = PLAY;
    button.addEventListener('click', () => this._go(strip));

    const text = document.createElement('div');
    text.className = 'strip-text';
    const name = document.createElement('span');
    name.className = 'strip-name';
    name.textContent = label;
    const sub = document.createElement('span');
    sub.className = 'strip-note';
    sub.textContent = note;
    text.append(name, sub);

    const paper = document.createElement('div');
    paper.className = 'strip-paper';
    paper.tabIndex = 0;
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', `Position in ${label}`);
    paper.setAttribute('aria-valuemin', '0');
    const canvas = document.createElement('canvas');
    canvas.dataset.key = key;
    const head = document.createElement('i');
    head.className = 'strip-head';
    paper.append(canvas, head);

    const tail = document.createElement('div');
    tail.className = 'strip-actions';
    tail.append(...actions);

    host.classList.add('strip');
    host.dataset.key = key;
    host.replaceChildren(button, text, paper, tail);
    const strip = { key, label, ink, span, host, button, paper, canvas, head, prepare, print: null };
    this.strips.set(key, strip);

    const timeAt = (event) => {
      const box = paper.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
      return Math.min(x * this._span(strip), this.player.duration(key));
    };
    paper.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      if (event.pointerType === 'mouse') paper.setPointerCapture(event.pointerId);
      this._go(strip, timeAt(event));
    });
    paper.addEventListener('pointermove', (event) => {
      if (paper.hasPointerCapture(event.pointerId) && this.player.active === key) this.player.seek(timeAt(event));
    });
    paper.addEventListener('keydown', (event) => {
      const delta = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[event.key];
      if (!delta) return;
      event.preventDefault();
      if (this.player.active === key) this.player.skip(delta);
      else this._go(strip, Math.max(0, (this.player.timeOn(key) ?? 0) + delta));
    });
    this.resize.observe(canvas);
    if (this.player.has(key)) this.refresh(key);
    this.sync();
  }

  unmount(key) {
    const strip = this.strips.get(key);
    if (!strip) return;
    this.resize.unobserve(strip.canvas);
    this.strips.delete(key);
  }

  /** Reads the sound again after it changed. */
  refresh(key) {
    const strip = this.strips.get(key);
    const source = this.player.sources.get(key);
    if (!strip || !source) return;
    strip.print = analyse(source.audio, source.sr);
    this._draw(strip);
  }

  setNote(key, note) {
    this.strips.get(key).host.querySelector('.strip-note').textContent = note;
  }

  /** Uses a print that was made earlier, for sounds that are not loaded yet. */
  setPrint(key, print) {
    this.strips.get(key).print = print;
    this._draw(this.strips.get(key));
  }

  async _go(strip, at) {
    if (!this.player.has(strip.key)) {
      if (!strip.prepare || strip.loading) return;
      this.player.unlock();
      strip.loading = true;
      strip.host.classList.add('is-loading');
      try {
        await strip.prepare();
      } finally {
        strip.loading = false;
        strip.host.classList.remove('is-loading');
      }
      if (!this.player.has(strip.key)) return;
    }
    if (at === undefined) this.player.toggle(strip.key);
    else this.player.play(strip.key, at);
  }

  _span(strip) {
    return strip.span?.() || this.player.duration(strip.key);
  }

  _draw(strip) {
    if (!strip?.print) return;
    const duration = this.player.duration(strip.key);
    drawPrint(strip.canvas, strip.print, strip.ink, duration ? Math.min(1, duration / this._span(strip)) : 1);
  }

  redraw() {
    for (const strip of this.strips.values()) this._draw(strip);
  }

  /** Shows which strip plays and where every related strip is. */
  sync() {
    for (const strip of this.strips.values()) {
      const active = this.player.active === strip.key;
      const playing = active && this.player.playing;
      strip.host.classList.toggle('is-active', active);
      strip.host.classList.toggle('is-playing', playing);
      strip.button.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} ${strip.label}`);
    }
    this.moveHeads();
  }

  moveHeads() {
    for (const strip of this.strips.values()) {
      const t = this.player.timeOn(strip.key);
      const span = this._span(strip);
      strip.head.hidden = t === null || !span || t > this.player.duration(strip.key);
      if (t === null || !span) continue;
      strip.head.style.left = `${Math.min(100, (t / span) * 100)}%`;
      if (this.player.active === strip.key) {
        strip.paper.setAttribute('aria-valuemax', String(Math.round(this.player.duration(strip.key))));
        strip.paper.setAttribute('aria-valuenow', String(Math.round(t)));
        strip.paper.setAttribute('aria-valuetext', formatTime(t));
      }
    }
  }
}
