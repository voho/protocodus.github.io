// @ts-check
/* The recordings on a device page: one play button, a waveform to seek in, one clip at a time.
   Until this runs, or if it cannot, each track keeps the browser's own player. */
(() => {
  'use strict';
  const players = [];

  for (const track of document.querySelectorAll('.track')) {
    const audio = track.querySelector('audio');
    const button = /** @type {HTMLButtonElement} */ (track.querySelector('.track-play'));
    const time = track.querySelector('time');
    const wave = track.querySelector('.track-wave');
    const title = track.querySelector('h3').textContent;
    const rawDur = time.dateTime || '';
    const durMatch = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(rawDur);
    const parsedLength = durMatch && (durMatch[1] || durMatch[2] || durMatch[3])
      ? Number(durMatch[1] || 0) * 3600 + Number(durMatch[2] || 0) * 60 + Number(durMatch[3] || 0)
      : (/^PT\d+(?:\.\d+)?S$/i.test(rawDur) ? Number(rawDur.slice(2, -1)) : 0);
    const length = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : 0;
    const total = time.textContent;

    const seek = document.createElement('input');
    Object.assign(seek, { type: 'range', className: 'track-seek', min: 0, max: length, step: 0.1, value: 0 });
    seek.setAttribute('aria-label', `Position in ${title}`);
    wave.prepend(seek);

    const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    const show = () => {
      const at = audio.ended ? 0 : audio.currentTime;
      const ratio = length > 0 ? Math.max(0, Math.min(1, at / length)) : 0;
      /** @type {HTMLElement} */ (track).style.setProperty('--played', String(ratio));
      seek.value = String(at);
      seek.setAttribute('aria-valuetext', `${clock(at)} of ${total}`);
      time.textContent = at > 0 ? clock(at) : total;
    };
    const play = async () => {
      for (const other of players) if (other !== audio) other.pause();
      try {
        await audio.play();
      } catch (error) {
        if (error.name === 'AbortError') return;
        // The browser refused or the file did not load: its own player says why.
        audio.hidden = false;
      }
    };
    const update = () => {
      track.classList.toggle('playing', !audio.paused);
      button.setAttribute('aria-label', `${audio.paused ? 'Play' : 'Pause'} ${title}`);
      show();
    };

    button.addEventListener('click', () => { if (audio.paused) play(); else audio.pause(); });
    seek.addEventListener('input', () => { audio.currentTime = Number(seek.value); show(); });
    for (const part of /** @type {NodeListOf<HTMLElement>} */ (track.querySelectorAll('[data-seek]'))) {
      part.hidden = false;
      part.addEventListener('click', () => { audio.currentTime = Number(part.dataset.seek); play(); });
    }
    for (const event of ['play', 'pause', 'ended']) audio.addEventListener(event, update);
    audio.addEventListener('timeupdate', show);
    audio.hidden = true;
    button.hidden = false;
    players.push(audio);
    /** @type {HTMLElement & { play?: () => Promise<void> }} */ (track).play = play;
  }

  // "Hear ..." in the opening goes to the recordings and starts the first one.
  const hear = document.querySelector('.hero-actions [data-analytics-cta="hero_listen"]');
  const first = /** @type {(HTMLElement & { play?: () => Promise<void> }) | null} */ (document.querySelector('.track'));
  if (hear && first) hear.addEventListener('click', () => first.play?.());
})();
