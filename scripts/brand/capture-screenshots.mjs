// Captures the raw screenshots of the README and the website from a running
// instance seeded with `npm run seed:demo` (see docs/development.md). Usage:
//   node scripts/brand/capture-screenshots.mjs <base> <email> <password> <out-dir>
// <password> is the instance's ADMIN_PASSWORD. Accounts sign in with an email:
// on a fresh instance the owner has none yet, so the first run gives it <email>.
// With DATA_DIR set to the instance's data folder, the demo's uploads are spread
// over the last days first, so the dashboard's chart isn't a single bar.
// CHROME_PATH defaults to /usr/bin/google-chrome.
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import sharp from "sharp";
import { demoPhoto } from "../demo-photos.mjs";

const [base, email, password, out] = process.argv.slice(2);
if (!out) throw new Error("usage: node scripts/brand/capture-screenshots.mjs <base> <email> <password> <out-dir>");
fs.mkdirSync(out, { recursive: true });
const host = new URL(base).hostname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--hide-scrollbars"] });

// The guest link shows on the share tab and the wall: it must be the demo address
// (the instance started with PUBLIC_URL=https://photos.example.com), never this machine's.
const DEMO_HOST = "photos.example.com";
async function assertDemoUrl(page, name) {
  const text = await page.evaluate(() => document.body.innerText + " " + [...document.querySelectorAll("input")].map((i) => i.value).join(" "));
  if (!text.includes(DEMO_HOST) || text.includes(new URL(base).host)) {
    throw new Error(`${name}: the page shows ${new URL(base).host} instead of ${DEMO_HOST}. Start the instance with PUBLIC_URL=https://${DEMO_HOST}.`);
  }
}

async function context(theme) {
  const c = await browser.createBrowserContext();
  const page = await c.newPage();
  await page.setExtraHTTPHeaders({ "Accept-Language": "en" });
  await page.goto(base + "/api/health");
  await c.setCookie({ name: "gr_theme", value: theme, domain: host, path: "/" });
  return page;
}

const call = (page, url, body, method = "POST") =>
  page.evaluate(
    async (url, body, method) => {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    url,
    body,
    method,
  );

async function signIn(page) {
  if ((await call(page, "/api/admin/login", { email, password })).status === 200) return;
  // A fresh instance: the owner has no email yet and signs in with the password alone.
  // Without an email, every admin page asks for one: give it the one passed here.
  const first = await call(page, "/api/admin/login", { password });
  if (first.status !== 200) throw new Error(`sign-in failed (${first.status}): check the email and password`);
  const set = await call(page, "/api/admin/me", { email, currentPassword: password }, "PATCH");
  if (set.status !== 200) throw new Error(`setting the account's email failed (${set.status}): ${JSON.stringify(set.body)}`);
}

// Admin: find the demo wedding, give it a logo and a styled QR code.
const admin = await context("light");
await admin.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
await signIn(admin);
const { events } = await admin.evaluate(() => fetch("/api/admin/events").then((r) => r.json()));
const event = events.find((e) => e.name === "Julie & Thomas");
if (!event) throw new Error("no \"Julie & Thomas\" event: seed the instance with npm run seed:demo");
const { id: eventId, slug } = event;

const logo = await sharp(
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><circle cx="256" cy="256" r="256" fill="#1c1c1e"/><text x="256" y="300" text-anchor="middle" font-family="serif" font-style="italic" font-size="170" fill="#ffc72c">J&amp;T</text></svg>`),
).png().toBuffer();
await admin.evaluate(
  async (eventId, b64) => {
    const form = new FormData();
    form.append("logo", new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }), "logo.png");
    const res = await fetch(`/api/admin/events/${eventId}/logo`, { method: "POST", body: form });
    if (!res.ok) throw new Error(`logo: ${res.status}`);
  },
  eventId,
  logo.toString("base64"),
);
const styled = await call(admin, `/api/admin/events/${eventId}`, { qrStyle: { modules: "rounded", eyes: "rounded", logo: true, label: "Scan me, take a photo" } }, "PATCH");
if (styled.status !== 200) throw new Error(`QR style: ${styled.status} ${JSON.stringify(styled.body)}`);

// Guest: join, sign, send four photos, then shoot the page on a phone in both themes.
const guest = await context("light");
await guest.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const photos = await Promise.all([0, 1, 2, 3].map(async (i) => (await demoPhoto(60 + i)).toString("base64")));
await guest.evaluate(
  async (slug, photos) => {
    await fetch(`/api/e/${slug}/join`, { method: "POST" });
    await fetch(`/api/e/${slug}/guest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Nora" }) });
    for (const b64 of photos) {
      const form = new FormData();
      form.append("photo", new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/jpeg" }), "photo.jpg");
      const res = await fetch(`/api/e/${slug}/photos`, { method: "POST", body: form });
      if (!res.ok) throw new Error(`upload: ${res.status}`);
    }
  },
  slug,
  photos,
);
for (const theme of ["light", "dark"]) {
  await guest.browserContext().setCookie({ name: "gr_theme", value: theme, domain: host, path: "/" });
  await guest.goto(`${base}/e/${slug}`, { waitUntil: "networkidle0" });
  await sleep(1200);
  await guest.screenshot({ path: path.join(out, theme === "light" ? "guest.png" : "guest-dark.png") });
}

if (process.env.DATA_DIR) {
  // Spread over the last six days, a few photos a day and most on the party's night.
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(path.join(process.env.DATA_DIR, "guestroll.db"));
  const rows = db.prepare("select id from activity where type = 'upload' order by id").all();
  const DAY = 86_400_000;
  const today = new Date().setHours(20, 0, 0, 0);
  const days = [5, 5, 4, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 1, 1, 0, 0];
  const move = db.prepare("update activity set created_at = ? where id = ?");
  rows.forEach(({ id }, i) => move.run(today - days[i % days.length] * DAY + (i % 7) * 900_000, id));
  db.close();
}

// Admin screens on a laptop, in both themes.
const adminDark = await context("dark");
await adminDark.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
await signIn(adminDark);
for (const [page, suffix] of [
  [admin, ""],
  [adminDark, "-dark"],
]) {
  for (const [name, url] of [
    ["dashboard", "/admin"],
    ["moderation", `/admin/events/${eventId}?tab=photos`],
    ["share", `/admin/events/${eventId}?tab=share`],
    ["settings", `/admin/events/${eventId}?tab=settings`],
  ]) {
    await page.goto(base + url, { waitUntil: "networkidle0" });
    await sleep(1000);
    if (name === "moderation") {
      const tiles = await page.$$("[data-tile]");
      for (const tile of tiles.slice(1, 4)) await tile.click();
      await page.mouse.move(0, 0);
      await sleep(500);
    }
    if (name === "share") await assertDemoUrl(page, name);
    await page.screenshot({ path: path.join(out, `${name}${suffix}.png`) });
    if (name === "dashboard") {
      // The figures and charts alone, below the events, for the website.
      const box = await page.evaluate(() => {
        let el = [...document.querySelectorAll("h2")].find((h) => h.textContent.trim() === "Uploads");
        while (el && !el.textContent.includes("Page views")) el = el.parentElement;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
      });
      if (!box) throw new Error("dashboard: no figures and \"Uploads\" chart");
      const pad = 24;
      await page.screenshot({ path: path.join(out, `stats${suffix}.png`), captureBeyondViewport: true, clip: { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 } });
    }
    if (name === "share") {
      // The QR code designer alone, for the website.
      const card = (await page.evaluateHandle(() => {
        const title = [...document.querySelectorAll("h2, h3")].find((h) => h.textContent.includes("QR code design"));
        // A Card (components/ui/Card.tsx): drawn with a ring, not a border.
        return title?.closest(".rounded-xl.ring-1");
      })).asElement();
      if (!card) throw new Error("share: no \"QR code design\" card");
      await card.scrollIntoView();
      await sleep(400);
      await card.screenshot({ path: path.join(out, `qr${suffix}.png`) });
    }
  }
}

await admin.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1.5 });
await admin.goto(`${base}/admin/events/${eventId}/wall`, { waitUntil: "networkidle0" });
await sleep(3000);
await assertDemoUrl(admin, "wall");
await admin.screenshot({ path: path.join(out, "wall.png") });

await browser.close();
console.log(`done: ${out}`);
