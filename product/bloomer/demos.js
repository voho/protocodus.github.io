// Leave native controls available if the clip buttons cannot be set up.
const demos = document.querySelectorAll('#listen audio');
function pauseOthers(selected) {
  for (const other of demos) {
    if (other !== selected && !other.paused) other.pause();
  }
}

for (const audio of demos) {
  // Native players send play asynchronously. Ignore stale events after a switch.
  audio.addEventListener('play', () => {
    if (!audio.hidden && !audio.paused) pauseOthers(audio);
  });

  const row = audio.closest('li');
  if (!row) continue;
  const button = row.querySelector('button');
  const title = audio.getAttribute('aria-label');
  const update = () => {
    button.classList.toggle('playing', !audio.paused);
    button.setAttribute('aria-label', (audio.paused ? 'Play ' : 'Pause ') + title);
  };
  button.addEventListener('click', async () => {
    if (!audio.paused) {
      audio.pause();
      return;
    }
    try {
      pauseOthers(audio);
      await audio.play();
    } catch (error) {
      if (error.name === 'AbortError') return;
      audio.hidden = false;
      button.hidden = true;
      audio.focus();
    }
  });
  audio.addEventListener('play', update);
  audio.addEventListener('pause', update);
  audio.addEventListener('timeupdate', () => {
    const progress = audio.duration && !audio.ended ? audio.currentTime / audio.duration : 0;
    row.style.setProperty('--progress', (progress * 100) + '%');
  });
  audio.hidden = true;
  button.hidden = false;
}
