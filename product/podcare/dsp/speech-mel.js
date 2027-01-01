// @ts-check
const SR = 16000;
const BANDS = 80;

/** The mel bands the model was trained on: Slaney's scale, each band with the same area. */
export function melBands(NFFT) {
  const step = Math.log(6.4) / 27;
  const top = 15 + Math.log(8) / step;
  const edges = Array.from({ length: BANDS + 2 }, (_, i) => {
    const mel = (top * i) / (BANDS + 1);
    return mel < 15 ? (mel * 200) / 3 : 1000 * Math.exp(step * (mel - 15));
  });
  return Array.from({ length: BANDS }, (_, b) => {
    const [low, mid, high] = edges.slice(b, b + 3);
    const first = Math.ceil((low * NFFT) / SR);
    const weights = [];
    for (let k = first; (k * SR) / NFFT < high; k++) {
      const hz = (k * SR) / NFFT;
      weights.push((Math.min((hz - low) / (mid - low), (high - hz) / (high - mid)) * 2) / (high - low));
    }
    return { first, weights };
  });
}
