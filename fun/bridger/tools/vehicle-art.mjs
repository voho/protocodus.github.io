// Redraws assets/bus.webp and assets/rocket.webp from the shapes below, and
// the blue and yellow cars from car.webp. Needs Playwright:
//   node fun/bridger/tools/vehicle-art.mjs
// Sizes match SPRITE_AXLES in js/physics.js: rear axle x, front axle x, ground y.
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const assets = new URL('../assets/', import.meta.url);
const DEFS = `
  <linearGradient id="cream" x2="0" y2="1"><stop stop-color="#fff3d2"/><stop offset=".6" stop-color="#ecd9ae"/><stop offset="1" stop-color="#cfb989"/></linearGradient>
  <linearGradient id="blue" x2="0" y2="1"><stop stop-color="#4f9fb8"/><stop offset=".45" stop-color="#33809c"/><stop offset="1" stop-color="#1e5670"/></linearGradient>
  <linearGradient id="glass" x2=".5" y2="1"><stop stop-color="#7fb0b5"/><stop offset=".5" stop-color="#4c7f89"/><stop offset="1" stop-color="#315f6b"/></linearGradient>
  <linearGradient id="chrome" x2="0" y2="1"><stop stop-color="#fff9e6"/><stop offset=".5" stop-color="#b9ad95"/><stop offset="1" stop-color="#776d5e"/></linearGradient>
  <linearGradient id="white" x2="0" y2="1"><stop stop-color="#d7dcd8"/><stop offset=".22" stop-color="#fffaec"/><stop offset=".62" stop-color="#d9d3c4"/><stop offset="1" stop-color="#8d8a88"/></linearGradient>
  <linearGradient id="red" x2="0" y2="1"><stop stop-color="#d9563b"/><stop offset=".25" stop-color="#ea6d4a"/><stop offset=".7" stop-color="#b5382a"/><stop offset="1" stop-color="#74201f"/></linearGradient>
  <linearGradient id="iron" x2="0" y2="1"><stop stop-color="#667079"/><stop offset=".4" stop-color="#434c57"/><stop offset="1" stop-color="#262c36"/></linearGradient>
  <linearGradient id="gold" x2="0" y2="1"><stop stop-color="#f3d081"/><stop offset=".5" stop-color="#cf9c3f"/><stop offset="1" stop-color="#83591f"/></linearGradient>
  <filter id="brush" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1">
    <feTurbulence type="fractalNoise" baseFrequency=".02 .16" numOctaves="3" seed="4" result="n"/>
    <feColorMatrix in="n" values="0 0 0 0 1  0 0 0 0 .95  0 0 0 0 .82  .5 0 0 0 -.19" result="light"/>
    <feColorMatrix in="n" values="0 0 0 0 .08  0 0 0 0 .08  0 0 0 0 .16  0 -.5 0 0 .29" result="dark"/>
    <feComposite in="light" in2="SourceAlpha" operator="in" result="l"/><feComposite in="dark" in2="SourceAlpha" operator="in" result="d"/>
    <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="l"/><feMergeNode in="d"/></feMerge>
  </filter>`;
const line = 'stroke="#2a2730" stroke-width="2.6" stroke-linejoin="round"';
const rivets = (x0, x1, y, step, fill = '#c9a45c') => Array.from({ length: Math.floor((x1 - x0) / step) + 1 }, (_, i) => `<circle cx="${x0 + i * step}" cy="${y}" r="2.4" fill="${fill}" stroke="#4a3520" stroke-width=".8"/>`).join('');
const pane = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="url(#glass)" stroke="#f3e2b8" stroke-width="6"/><rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="14" fill="none" ${line} style="stroke-width:1.6"/>
  <path d="M${x + w * 0.16} ${y + h * 0.84}L${x + w * 0.52} ${y + h * 0.12}H${x + w * 0.74}L${x + w * 0.4} ${y + h * 0.84}Z" fill="#dcebe4" opacity=".3"/>`;

const bus = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="290" viewBox="0 0 1024 290"><defs>${DEFS}</defs><g filter="url(#brush)">
  <path d="M150 18h560l10 -9q4 -5 -4 -5H148q-8 0 -5 6z" fill="url(#chrome)" ${line}/>
  <path d="M24 60Q28 18 70 16H930Q972 18 985 60L1002 150V236Q1002 262 984 270H883A58 58 0 0 0 770 270H337A58 58 0 0 0 223 270H34Q18 268 18 244V120Z" fill="url(#blue)" ${line}/>
  <path d="M24 60Q28 18 70 16H930Q972 18 985 60L996 118Q920 158 760 160H19V120Z" fill="url(#cream)" ${line}/>
  <path d="M19 160H760Q920 158 997 122" fill="none" stroke="url(#chrome)" stroke-width="7"/><path d="M19 164.500H760Q920 162.500 998 127" fill="none" stroke="#2a2730" stroke-width="1.6"/>
  ${[42, 146, 250, 354, 458, 562].map((x) => pane(x, 46, 88, 78)).join('')}
  <path d="M668 46H728V262H668Z" fill="url(#cream)" ${line}/><rect x="676" y="54" width="44" height="92" rx="7" fill="url(#glass)" stroke="#8d7c59" stroke-width="2.500"/><path d="M698 54V262" ${line} style="stroke-width:2"/><path d="M686 170V206" stroke="#8a6a32" stroke-width="5" stroke-linecap="round"/>
  ${pane(748, 46, 92, 78)}
  <path d="M862 46H934Q956 50 964 74L975 120Q930 134 862 134Z" fill="url(#glass)" stroke="#f3e2b8" stroke-width="6"/><path d="M890 126L914 52H934L912 126Z" fill="#dcebe4" opacity=".34"/>
  <path d="M223 270A58 58 0 0 1 337 270" fill="none" stroke="#174357" stroke-width="9"/><path d="M770 270A58 58 0 0 1 883 270" fill="none" stroke="#174357" stroke-width="9"/>
  <rect x="940" y="236" width="72" height="22" rx="9" fill="url(#chrome)" ${line}/><rect x="12" y="236" width="62" height="22" rx="9" fill="url(#chrome)" ${line}/>
  <ellipse cx="988" cy="186" rx="11" ry="20" fill="#fff6d8" stroke="#7f6a42" stroke-width="5"/><rect x="18" y="176" width="13" height="34" rx="4" fill="#c33a2a" stroke="#6b1c18" stroke-width="2"/>
  <path d="M350 214H650M350 226H650" stroke="#8fc6d2" stroke-width="2.4" opacity=".55"/>
</g></svg>`;

const rocket = `<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="262" viewBox="0 0 1040 262"><defs>${DEFS}</defs><g filter="url(#brush)">
  <path d="M96 40L36 6L20 30L58 84Z" fill="url(#red)" ${line}/>
  <path d="M60 78L8 66V150L60 138Z" fill="url(#iron)" ${line}/><path d="M22 70V146M38 73V142" stroke="#8d969b" stroke-width="2.4"/>
  <path d="M58 40Q240 16 470 22Q640 30 742 108Q640 186 470 194Q240 200 58 176Q46 108 58 40Z" fill="url(#white)" ${line}/>
  <path d="M598 47Q684 70 742 108Q684 146 598 169Q622 108 598 47Z" fill="url(#red)" ${line}/>
  <path d="M96 34L140 29Q128 108 140 187L96 182Q84 108 96 34Z" fill="url(#red)" ${line}/><path d="M430 21L456 21.500Q470 108 456 194.500L430 195Q444 108 430 21Z" fill="url(#gold)" ${line} style="stroke-width:2"/>
  <g fill="#4a6f7b" stroke="#c79a45" stroke-width="7"><circle cx="528" cy="96" r="21"/><circle cx="376" cy="96" r="17"/><circle cx="316" cy="96" r="17"/></g><path d="M516 104L532 82" stroke="#dcebe4" stroke-width="5" stroke-linecap="round"/>
  <path d="M190 74l8 17 19 2 -14 13 4 19 -17 -10 -17 10 4 -19 -14 -13 19 -2z" fill="url(#red)" stroke="#6b2220" stroke-width="1.6"/>
  ${rivets(150, 420, 176, 24, '#a9a59a')}${rivets(476, 590, 170, 22, '#a9a59a')}
  <path d="M86 150L210 96L262 178L130 214Z" fill="url(#red)" ${line}/>
  <path d="M100 176H170V222H92ZM430 176H510V222H438ZM620 158H664V222H626Z" fill="url(#gold)" ${line}/><path d="M154 60Q146 118 152 206M470 34Q486 120 474 206" fill="none" stroke="#3a3d44" stroke-width="6"/>
  <path d="M8 206H716L752 176H800V222H700L690 244H8Z" fill="url(#iron)" ${line}/>${rivets(28, 690, 225, 32)}<path d="M8 212H712" stroke="#e4b34b" stroke-width="4" stroke-dasharray="22 14"/>
  <path d="M772 226H1012V244H772Z" fill="url(#iron)" ${line}/>
  <path d="M842 60Q844 48 858 48H942Q958 50 966 66L984 128L1006 140Q1012 144 1012 154V232H972A49 49 0 0 0 875 232H842Z" fill="url(#gold)" ${line}/>
  <path d="M842 60Q844 48 858 48H942Q958 50 966 66L970 80H842Z" fill="url(#cream)" ${line}/>
  <path d="M902 74H944Q952 76 956 86L967 126H902Z" fill="url(#glass)" stroke="#fff0c8" stroke-width="5"/><path d="M918 124L934 78H946L934 124Z" fill="#dcebe4" opacity=".4"/>
  <rect x="852" y="76" width="36" height="48" rx="6" fill="url(#glass)" stroke="#fff0c8" stroke-width="5"/><path d="M895 134V204M858 146H876" ${line}/>
  <path d="M875 232A49 49 0 0 1 972 232" fill="none" stroke="#6f4a18" stroke-width="8"/>
  <rect x="978" y="206" width="42" height="24" rx="7" fill="url(#chrome)" ${line}/><ellipse cx="1008" cy="172" rx="8" ry="14" fill="#fff6d8" stroke="#7f5a22" stroke-width="4"/>
  <rect x="816" y="20" width="14" height="190" rx="6" fill="url(#chrome)" ${line}/><path d="M812 24Q824 6 842 14" fill="none" stroke="#8b8171" stroke-width="10"/>
  <rect x="876" y="34" width="36" height="14" rx="5" fill="#ff9d3c" stroke="#8a4a14" stroke-width="2"/>
</g></svg>`;

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage();
const save = async (name, code, args) => {
  const url = await page.evaluate(code, args);
  await writeFile(new URL(`${name}.webp`, assets), Buffer.from(url.split(',')[1], 'base64'));
};
const paint = async (svg) => {
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.width; canvas.height = img.height;
  canvas.getContext('2d').drawImage(img, 0, 0);
  return canvas.toDataURL('image/webp', 0.9);
};
await save('bus', paint, bus);
await save('rocket', paint, rocket);
// Repaint only the red bodywork, keeping its brush marks, glass and chrome.
const repaint = async ({ source, hue, sat, light }) => {
  const img = new Image(); img.src = source; await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.width; canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height), d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const [r, g, b] = [d[i], d[i + 1], d[i + 2]], max = Math.max(r, g, b), min = Math.min(r, g, b);
    const red = Math.max(0, Math.min(1, ((max - min) / (max || 1) - 0.58) * 6)) * (r === max && g < r * 0.62 ? 1 : 0);
    if (!red) continue;
    const l = Math.min(0.92, (max + min) / 510 * light), a = sat * Math.min(l, 1 - l);
    [0, 8, 4].forEach((n, c) => {
      const k = (n + hue / 30) % 12, v = 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
      d[i + c] += (v - d[i + c]) * red;
    });
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/webp', 0.9);
};
const source = `data:image/webp;base64,${(await readFile(new URL('car.webp', assets))).toString('base64')}`;
await save('car-blue', repaint, { source, hue: 203, sat: 0.55, light: 1.12 });
await save('car-yellow', repaint, { source, hue: 42, sat: 0.78, light: 1.42 });
await browser.close();
