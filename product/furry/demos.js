// Keep the three passes mutually exclusive, including rapid switches on mobile.
const clips = document.querySelectorAll('#demo audio');
for (const clip of clips) {
  clip.addEventListener('play', () => {
    if (clip.paused) return;
    for (const other of clips) {
      if (other !== clip && !other.paused) other.pause();
    }
  });
}
