// Encodes the screenshots of the website's home page (docs/index.md, the
// `home-shot` figures) as WebP under docs/public/img/. Usage:
//   node scripts/brand/site-shots.mjs <raw-dir>
// <raw-dir> is what capture-screenshots.mjs wrote: guest*.png (390x844 phone at
// 3x), moderation*.png (1440x900 at 2x), qr*.png (the QR code designer's card)
// and stats*.png (the dashboard's figures and charts), light and -dark.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "docs/public/img");
const [raw] = process.argv.slice(2);
if (!raw) throw new Error("usage: node scripts/brand/site-shots.mjs <raw-dir>");

const roundedMask = (w, h, r) => Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" ry="${r}"/></svg>`);

/** A phone: dark bezel, rounded screen, on a transparent background. */
async function phone(file, screenWidth) {
  const { data, info } = await sharp(path.join(raw, file)).resize({ width: screenWidth }).toBuffer({ resolveWithObject: true });
  const screen = await sharp(data).composite([{ input: roundedMask(info.width, info.height, Math.round(screenWidth * 0.11)), blend: "dest-in" }]).png().toBuffer();
  const bezel = Math.round(screenWidth * 0.035);
  const w = info.width + bezel * 2;
  const h = info.height + bezel * 2;
  const body = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${Math.round(w * 0.14)}" fill="#151618"/></svg>`);
  return sharp(body).composite([{ input: screen, left: bezel, top: bezel }]);
}

// name: [raw file, width of the WebP]
const SHOTS = {
  moderation: ["moderation", 1920],
  qr: ["qr", 1600],
  dashboard: ["stats", 1920],
};

for (const [theme, suffix] of [
  ["light", ""],
  ["dark", "-dark"],
]) {
  const files = [`guest${suffix}.png`, ...Object.values(SHOTS).map(([file]) => `${file}${suffix}.png`)];
  const missing = files.filter((f) => !fs.existsSync(path.join(raw, f)));
  if (missing.length) throw new Error(`missing in ${raw}: ${missing.join(", ")}`);

  await (await phone(`guest${suffix}.png`, 1170)).webp({ quality: 82, effort: 6 }).toFile(path.join(out, `guest-${theme}.webp`));
  for (const [name, [file, width]] of Object.entries(SHOTS)) {
    await sharp(path.join(raw, `${file}${suffix}.png`)).resize({ width, withoutEnlargement: true }).webp({ quality: 82, effort: 6 }).toFile(path.join(out, `${name}-${theme}.webp`));
  }
}
for (const f of fs.readdirSync(out).filter((f) => /^(guest|moderation|qr|dashboard)-(light|dark)\.webp$/.test(f)).sort()) {
  console.log(`${f}  ${Math.round(fs.statSync(path.join(out, f)).size / 1024)} KB`);
}
