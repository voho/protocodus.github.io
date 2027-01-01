// Hold the compressed recordings for this session. The media element decodes only
// the portion it is playing, and changing tracks never requires the network.
const tracks = ['fingers-of-grey', 'blood-on-the-rampart', 'before-the-iron-gate'];

export function createMusic(player) {
  const playlist = [];
  let index = 0;
  let activated = false;
  let enabled = false;
  let paused = false;
  let preparing;

  function sync() {
    if (!enabled || !activated || paused || !playlist.length) {
      player.pause();
      return;
    }
    if (player.paused) player.play().catch(() => {});
  }

  player.addEventListener('ended', () => {
    if (!playlist.length) return;
    index = (index + 1) % playlist.length;
    player.src = playlist[index];
    sync();
  });

  let level = 1;
  return {
    // A blast pushes the music down for a moment, and it swells back after.
    duck(events, dt) {
      let blast = 0;
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === 'explosion' || e.type === 'lost') {
          const strength = e.strength ?? 1;
          if (strength > blast) blast = strength;
        }
      }
      const next = blast ? Math.min(level, 1 - 0.6 * Math.min(1, blast)) : Math.min(1, level + dt * 0.5);
      if (next === level) return;
      level = next;
      player.volume = level;
    },
    prepare() {
      if (!preparing) {
        preparing = (async () => {
          // One at a time, so the first piece can start while the rest arrive.
          for (const name of tracks) {
            try {
              const response = await fetch(new URL('./assets/music/' + name + '.mp3', import.meta.url));
              if (!response.ok) continue;
              playlist.push(URL.createObjectURL(await response.blob()));
              if (playlist.length > 1) continue;
              player.src = playlist[0];
              sync();
            } catch {
              // The siege goes on without this piece.
            }
          }
        })();
      }
      return preparing;
    },
    enable(value) {
      enabled = value;
      sync();
    },
    activate() {
      activated = true;
      sync();
    },
    pause(value) {
      paused = value;
      sync();
    },
  };
}
