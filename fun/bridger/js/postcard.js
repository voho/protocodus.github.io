// The picture on the win card: the crossing at mid-river, framed like a postcard.
const WIDTH = 1040, HEIGHT = 660, EDGE = 24, PICTURE = 520;
const FONT = '"Space Grotesk", system-ui, sans-serif';

/* Keep the part of the stage around the bridge, before the controls or the
   celebration get in the way. */
export function takePicture(stage, view, mission) {
  const picture = document.createElement('canvas');
  picture.width = WIDTH - 2 * EDGE; picture.height = PICTURE;
  const aspect = picture.width / picture.height, k = stage.width / view.width;
  const w = Math.min(view.width, view.height * aspect, (mission.right - mission.left + 15) * view.scale), h = w / aspect;
  const x = Math.max(0, Math.min(view.width - w, view.sx((mission.left + mission.right) / 2) - w / 2));
  const y = Math.max(0, Math.min(view.height - h, view.sy(0) - h * 0.56));
  picture.getContext('2d').drawImage(stage, x * k, y * k, w * k, h * k, 0, 0, picture.width, picture.height);
  return picture;
}

export function drawPostcard(card, picture, title, note) {
  card.width = WIDTH; card.height = HEIGHT;
  const ctx = card.getContext('2d'), base = PICTURE + EDGE + 73;
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.drawImage(picture, EDGE, EDGE);
  ctx.fillStyle = '#26303a';
  ctx.font = `600 46px ${FONT}`;
  ctx.fillText(title, EDGE + 6, base);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#66717c';
  ctx.font = `500 32px ${FONT}`;
  ctx.fillText(note, WIDTH - EDGE - 6, base);
}

export function savePostcard(card, name) {
  card.toBlob((blob) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${name}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
}
