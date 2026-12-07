// Demo photos for screenshots and the seed script. Usage to write files:
//   node scripts/demo-photos.mjs <out-dir> [count]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// Party lights, confetti and sparklers: believable as event photos without
// showing anyone. The bokeh scenes are the ones of src/lib/demo/photos.ts.
const SCENES = [
  { sky: ["#2a1608", "#0d0603"], lights: ["#ffcf6b", "#ff9a3c", "#fff1c9"] },
  { sky: ["#1b0d24", "#07030b"], lights: ["#ff7ab6", "#c58bff", "#ffd0f0"] },
  { sky: ["#091a2a", "#03080d"], lights: ["#7cc9ff", "#ffe08a", "#b9f0ff"] },
  { sky: ["#2a0d0d", "#0b0303"], lights: ["#ff6b4a", "#ffb35c", "#ffe2b8"] },
  { sky: ["#0e1f14", "#030805"], lights: ["#b8ff8a", "#ffe08a", "#e9ffd6"] },
  { sky: ["#241a05", "#0a0702"], lights: ["#ffe27a", "#ffffff", "#ffb84d"] },
];

const CONFETTI = ["#ffc72c", "#ff6a13", "#e8436f", "#2f7de1", "#27b17a", "#ffffff", "#8a5cf6"];
const BACKDROPS = [
  ["#f7e9dc", "#e9c7ae"],
  ["#e6eef5", "#b9cfe2"],
  ["#f3e6ef", "#dcb9cf"],
  ["#eef2e4", "#cbd8b4"],
];

function rand(seed) {
  let x = seed * 9301 + 49297;
  return () => ((x = (x * 9301 + 49297) % 233280) / 233280);
}

const f = (n) => n.toFixed(0);

/** Out-of-focus lights: the original scenes. */
function bokeh(scene, r, w, h) {
  const lights = Array.from({ length: 46 }, (_, k) => {
    const color = scene.lights[k % scene.lights.length];
    const radius = 18 + r() * (k < 10 ? 140 : 60);
    return `<circle cx="${f(r() * w)}" cy="${f(h * 0.15 + r() * h * 0.6)}" r="${f(radius)}" fill="${color}" opacity="${(0.12 + r() * 0.5).toFixed(2)}"/>`;
  }).join("");
  return `<rect width="100%" height="100%" fill="url(#g)"/>
    <g filter="url(#b)">${lights}</g>`;
}

/** Strings of bulbs across the night, in focus, soft lights behind. */
function stringLights(scene, r, w, h) {
  const back = Array.from({ length: 24 }, (_, k) => `<circle cx="${f(r() * w)}" cy="${f(h * 0.4 + r() * h * 0.5)}" r="${f(20 + r() * 70)}" fill="${scene.lights[k % 3]}" opacity="${(0.08 + r() * 0.25).toFixed(2)}"/>`).join("");
  const strands = [];
  const bulbs = [];
  for (let s = 0; s < 3; s++) {
    const y0 = h * (0.1 + s * 0.17 + r() * 0.06);
    const y1 = h * (0.08 + s * 0.15 + r() * 0.08);
    const sag = h * (0.12 + r() * 0.1);
    strands.push(`<path d="M -20 ${f(y0)} Q ${f(w / 2)} ${f((y0 + y1) / 2 + sag * 2)} ${f(w + 20)} ${f(y1)}" stroke="#000" stroke-opacity="0.7" stroke-width="3" fill="none"/>`);
    for (let t = 0.03; t < 1; t += 0.055) {
      const x = (1 - t) * (1 - t) * -20 + 2 * (1 - t) * t * (w / 2) + t * t * (w + 20);
      const y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * ((y0 + y1) / 2 + sag * 2) + t * t * y1;
      const color = scene.lights[Math.floor(r() * 3)];
      bulbs.push(`<circle cx="${f(x)}" cy="${f(y + 14)}" r="34" fill="${color}" opacity="0.35" filter="url(#glow)"/><circle cx="${f(x)}" cy="${f(y + 14)}" r="9" fill="${color}"/><circle cx="${f(x - 2)}" cy="${f(y + 11)}" r="3" fill="#fff" opacity="0.9"/>`);
    }
  }
  return `<rect width="100%" height="100%" fill="url(#g)"/>
    <g filter="url(#b)">${back}</g>${strands.join("")}${bulbs.join("")}`;
}

/** Confetti falling in front of a pale wall: some in focus, some not. */
function confetti(_scene, r, w, h, i) {
  const [top, bottom] = BACKDROPS[i % BACKDROPS.length];
  const piece = (blur) => {
    const color = CONFETTI[Math.floor(r() * CONFETTI.length)];
    const x = r() * w;
    const y = r() * h;
    const size = blur ? 30 + r() * 40 : 14 + r() * 22;
    const shape = r() < 0.6
      ? `<rect x="${f(-size / 2)}" y="${f(-size / 4)}" width="${f(size)}" height="${f(size / 2)}" rx="2" fill="${color}"/>`
      : `<circle r="${f(size / 3)}" fill="${color}"/>`;
    return `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(r() * 360)})"${blur ? ' filter="url(#b)" opacity="0.8"' : ""}>${shape}</g>`;
  };
  return `<rect width="100%" height="100%" fill="url(#p)"/>
    <defs><linearGradient id="p" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
    ${Array.from({ length: 22 }, () => piece(true)).join("")}${Array.from({ length: 150 }, () => piece(false)).join("")}`;
}

/** Sparkler trails drawn in the dark, the way a long exposure records them. */
function sparklers(scene, r, w, h) {
  const trails = Array.from({ length: 4 }, () => {
    let x = w * (0.15 + r() * 0.7);
    let y = h * (0.25 + r() * 0.5);
    let d = `M ${f(x)} ${f(y)}`;
    for (let k = 0; k < 5; k++) {
      const cx = x + (r() - 0.5) * w * 0.4;
      const cy = y + (r() - 0.5) * h * 0.4;
      x = Math.min(w * 0.95, Math.max(w * 0.05, x + (r() - 0.5) * w * 0.35));
      y = Math.min(h * 0.9, Math.max(h * 0.1, y + (r() - 0.5) * h * 0.35));
      d += ` Q ${f(cx)} ${f(cy)} ${f(x)} ${f(y)}`;
    }
    return `<path d="${d}" stroke="#ffb84d" stroke-width="22" opacity="0.45" fill="none" stroke-linecap="round" filter="url(#glow)"/><path d="${d}" stroke="#fff6d8" stroke-width="5" fill="none" stroke-linecap="round"/>`;
  }).join("");
  const sparks = Array.from({ length: 90 }, () => `<circle cx="${f(r() * w)}" cy="${f(h * 0.1 + r() * h * 0.8)}" r="${(1 + r() * 3).toFixed(1)}" fill="#ffe9b0" opacity="${(0.4 + r() * 0.6).toFixed(2)}"/>`).join("");
  return `<rect width="100%" height="100%" fill="url(#g)"/>
    <g filter="url(#b)"><circle cx="${f(w * 0.3)}" cy="${f(h * 0.8)}" r="${f(w * 0.2)}" fill="${scene.lights[1]}" opacity="0.12"/></g>${trails}${sparks}`;
}

const STYLES = [bokeh, stringLights, confetti, sparklers];

export function demoPhoto(i) {
  const scene = SCENES[i % SCENES.length];
  const r = rand(i + 1);
  const portrait = i % 3 === 1;
  const [w, h] = portrait ? [1200, 1600] : [1600, 1200];
  const style = STYLES[Math.floor(i / SCENES.length + i) % STYLES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scene.sky[0]}"/><stop offset="1" stop-color="${scene.sky[1]}"/></linearGradient>
      <filter id="b"><feGaussianBlur stdDeviation="${(6 + r() * 10).toFixed(1)}"/></filter>
      <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
      <radialGradient id="v" cx="50%" cy="45%" r="75%"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></radialGradient>
    </defs>
    ${style(scene, r, w, h, i)}
    <rect width="100%" height="100%" fill="url(#v)"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 86 }).toBuffer();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [out, count = "8"] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  for (let i = 0; i < Number(count); i++) fs.writeFileSync(path.join(out, `demo-${String(i).padStart(2, "0")}.jpg`), await demoPhoto(i));
}
