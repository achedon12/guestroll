// Encodes the screenshots of the home page (src/app/page.tsx) as AVIF and WebP,
// at the widths the page asks for, and writes the module that imports them.
// The raw screenshots come from a running, seeded instance (docs/development.md):
//   node scripts/brand/home-shots.mjs <raw-dir>
// Expected in <raw-dir>, at 2x or 3x, in both themes (-light and -dark):
// guest-*.png (top of the guest page) and prints-*.png (the same page scrolled
// to the guest's photos) on a 390x844 phone; dashboard-*.png, moderation-*.png
// (three photos selected) and gallery-*.png (a gallery link) on a 1440x900
// laptop. Once: wall.png (1600x900) and poster.png (the printable QR card, on a
// 1440x1195 window: the crop below is fractions of that).
// The instance runs with PUBLIC_URL=https://photos.example.com (the wall and
// poster print it), and the gallery is shot once unlocked, not its password page.
//
// Encoded once, here, rather than by the image optimizer at runtime: the Docker
// image can't write next/image's cache, so it would encode on every request.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "src/components/home/shots");
const [raw] = process.argv.slice(2);
if (!raw) throw new Error("usage: node scripts/brand/home-shots.mjs <raw-dir>");

const PHONE = [320, 480, 640, 960];
const WINDOW = [640, 960, 1280, 1920];

// name: [file, widths, crop as fractions of the source (left, top, width, height)]
const SHOTS = {
  guestLight: ["guest-light.png", PHONE],
  guestDark: ["guest-dark.png", PHONE],
  printsLight: ["prints-light.png", PHONE],
  printsDark: ["prints-dark.png", PHONE],
  dashboardLight: ["dashboard-light.png", WINDOW],
  dashboardDark: ["dashboard-dark.png", WINDOW],
  moderationLight: ["moderation-light.png", WINDOW],
  moderationDark: ["moderation-dark.png", WINDOW],
  galleryLight: ["gallery-light.png", WINDOW],
  galleryDark: ["gallery-dark.png", WINDOW],
  wall: ["wall.png", WINDOW],
  poster: ["poster.png", [360, 540, 720, 1080], [0.27, 0.21, 0.46, 0.63]],
};

// Wrong raw shots fail here, before the current ones are removed, rather than land on the home page.
const poster = await sharp(path.join(raw, "poster.png")).metadata();
if (Math.abs(poster.height / poster.width - 1195 / 1440) > 0.01) {
  throw new Error(`poster.png is ${poster.width}x${poster.height}: shoot it on a 1440x1195 window (at 2x or 3x), or the crop cuts the code.`);
}
for (const file of ["gallery-light.png", "gallery-dark.png"]) {
  // A grid of photos is busy (entropy about 4.5); the album's password page is a flat form (about 0.6).
  if ((await sharp(path.join(raw, file)).stats()).entropy < 3) throw new Error(`${file} looks like the album's password page: unlock the gallery before shooting it.`);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const imports = [];
const entries = [];
let n = 0;
for (const [name, [file, widths, crop]] of Object.entries(SHOTS)) {
  let source = sharp(path.join(raw, file));
  const meta = await source.metadata();
  if (crop) {
    const [l, t, w, h] = crop;
    source = source.extract({ left: Math.round(meta.width * l), top: Math.round(meta.height * t), width: Math.round(meta.width * w), height: Math.round(meta.height * h) });
  }
  const base = await source.png().toBuffer({ resolveWithObject: true });
  const { width, height } = base.info;
  const sources = { avif: [], webp: [] };
  for (const w of widths.filter((w) => w <= width)) {
    const kebab = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    for (const [format, encode] of [
      ["avif", (s) => s.avif({ quality: 52, effort: 6 })],
      ["webp", (s) => s.webp({ quality: 74, effort: 6 })],
    ]) {
      const fileName = `${kebab}-${w}.${format}`;
      await encode(sharp(base.data).resize({ width: w })).toFile(path.join(out, fileName));
      const id = `i${n++}`;
      imports.push(`import ${id} from "./${fileName}";`);
      sources[format].push(`[url(${id}), ${w}]`);
    }
  }
  entries.push(`  ${name}: { width: ${width}, height: ${height}, avif: [${sources.avif.join(", ")}], webp: [${sources.webp.join(", ")}] },`);
}

fs.writeFileSync(
  path.join(out, "index.ts"),
  `// Written by scripts/brand/home-shots.mjs: run it again rather than editing this file.
${imports.join("\n")}

// Emitted as plain assets (next.config.ts): the import is the file's URL.
const url = (file: unknown): string => (typeof file === "string" ? file : (file as { src: string }).src);

export type Shot = { width: number; height: number; avif: [string, number][]; webp: [string, number][] };

export const shots = {
${entries.join("\n")}
} satisfies Record<string, Shot>;
`,
);
console.log(`${n} files in ${path.relative(root, out)}`);
