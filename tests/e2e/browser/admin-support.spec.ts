import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, ADMIN_PASSWORD, createEvent, uniqueSuffix } from "../helpers";

const SUPPORT_MIN_PHOTOS = 20;
const SUPPORT_HOSTS = /ko-fi\.com|paypal\.(me|com)|github\.com\/sponsors/;

/** Every link on the page that goes to a donation platform, or is marked as one. */
async function donationLinks(page: Page) {
  return page.locator("a").evaluateAll((links, pattern) => links.filter((a) => new RegExp(pattern).test((a as HTMLAnchorElement).href) || a.hasAttribute("data-support")).map((a) => (a as HTMLAnchorElement).href), SUPPORT_HOSTS.source);
}

/** An event that is over, with enough photos for the card, none waiting. */
async function endedEvent(baseURL: string) {
  const host = await admin(baseURL);
  const event = await createEvent(host, { name: `Over ${uniqueSuffix()}` });
  await importPhotos(host, event.id, SUPPORT_MIN_PHOTOS);
  expect((await host.post(`/api/admin/events/${event.id}/end`)).ok()).toBe(true);
  return { host, event };
}

test.describe("support links in the admin", () => {
  test("a discreet footer on every page of the panel, links in a new tab", async ({ page, baseURL }) => {
    await signInPage(page, baseURL!);
    for (const url of ["/admin", "/admin/events", "/admin/settings/account"]) {
      await page.goto(url);
      const footer = page.getByRole("contentinfo");
      await expect(footer.getByText("Guestroll is free and open source.")).toBeVisible();
      const links = footer.locator("a[data-support]");
      expect(await links.evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href))).toEqual([
        "https://ko-fi.com/achedon12",
        "https://www.paypal.me/achedon12",
        "https://github.com/sponsors/achedon12",
      ]);
      for (const link of await links.all()) {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      }
      await expect(footer.getByRole("link", { name: "Support the project: Ko-fi (opens in a new tab)" })).toBeVisible();
    }
    // Settings → System, for the owner: the same links as buttons, under About.
    await page.goto("/admin/settings/system");
    await expect(page.locator("#support a[data-support]")).toHaveCount(3);
  });

  test("the card shows on the Share tab of an event that is over; Later hides it, the footer stays", async ({ page, baseURL }) => {
    const { event } = await endedEvent(baseURL!);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const card = page.locator("[data-support-card]");
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("heading", { name: "Did Guestroll do the job?" })).toBeVisible();
    await expect(card.locator("a[data-support]")).toHaveCount(3);
    // In the flow of the page, never in a dialog.
    expect(await card.evaluate((el) => el.closest("dialog, [role=dialog]") === null)).toBe(true);

    await card.getByRole("button", { name: "Later" }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("contentinfo")).toBeFocused();
    await expect(page.getByRole("contentinfo").locator("a[data-support]")).toHaveCount(3);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("guestroll_support") ?? "null"));
    expect(stored.never).toBe(false);
    expect(stored.hiddenUntil - Date.now()).toBeGreaterThan(13.9 * 24 * 60 * 60 * 1000);

    // Hidden on the next visit too.
    await page.reload();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(card).toHaveCount(0);

    // Fifteen days later, it may come back.
    await page.evaluate(() => localStorage.setItem("guestroll_support", JSON.stringify({ hiddenUntil: Date.now() - 1, never: false })));
    await page.reload();
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: "Don't show again" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("no card before the event ends, while moderating, or for an organizer", async ({ page, baseURL, browser }) => {
    const host = await admin(baseURL!);
    const running = await createEvent(host);
    await importPhotos(host, running.id, SUPPORT_MIN_PHOTOS);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${running.id}?tab=share`);
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(page.locator("[data-support-card]")).toHaveCount(0);

    const { event } = await endedEvent(baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    await expect(page.locator("[data-tile]").first()).toBeVisible();
    await expect(page.locator("[data-support-card]")).toHaveCount(0);

    // An organizer of that event: the footer, never the card.
    const username = `org${uniqueSuffix()}`;
    const res = await host.post("/api/admin/accounts", { data: { username, name: "Org", role: "organizer", eventIds: [event.id] } });
    expect(res.status()).toBe(201);
    const { password } = await res.json();
    const context = await browser.newContext();
    const organizer = await context.newPage();
    expect((await organizer.request.post("/api/admin/login", { data: { username, password }, headers: { Origin: baseURL! } })).ok()).toBe(true);
    await organizer.goto(`/admin/events/${event.id}?tab=share`);
    await expect(organizer.getByRole("contentinfo").locator("a[data-support]")).toHaveCount(3);
    await expect(organizer.locator("[data-support-card]")).toHaveCount(0);
    await context.close();
  });

  test("nothing on the live wall or the poster", async ({ page, baseURL }) => {
    const { event } = await endedEvent(baseURL!);
    await signInPage(page, baseURL!);
    for (const url of [`/admin/events/${event.id}/wall`, `/admin/events/${event.id}/poster`]) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      expect(await donationLinks(page)).toEqual([]);
    }
  });
});

/** SUPPORT_LINKS is read when the server starts: this one runs on its own server, from the same build. */
test.describe("SUPPORT_LINKS=off", () => {
  const port = Number(process.env.E2E_PORT ?? 3210) + 5;
  let server: { child: ChildProcess; dir: string } | null = null;

  test.afterAll(() => {
    server?.child.kill();
    if (server) fs.rmSync(server.dir, { recursive: true, force: true });
  });

  test("removes everything from the admin", async ({ page }) => {
    await new Promise<void>((resolve, reject) => {
      const probe = net.createServer();
      probe.once("error", () => reject(new Error(`port ${port} is taken: set E2E_PORT so that E2E_PORT+5 is free`)));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-support-"));
    const child = spawn(process.execPath, ["scripts/start.mjs"], {
      env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", DATA_DIR: dir, ADMIN_PASSWORD, SECURE_COOKIES: "false", UPDATE_CHECK: "false", DEFAULT_LOCALE: "en", SUPPORT_LINKS: "off" },
      stdio: ["ignore", "ignore", "ignore"],
    });
    server = { child, dir };
    const url = `http://127.0.0.1:${port}`;
    await expect.poll(() => fetch(`${url}/api/health`).then((r) => r.ok).catch(() => false), { timeout: 20_000 }).toBe(true);

    const { event } = await endedEvent(url);
    expect((await page.request.post(`${url}/api/admin/login`, { data: { password: ADMIN_PASSWORD }, headers: { Origin: url } })).ok()).toBe(true);
    for (const target of ["/admin", `/admin/events/${event.id}?tab=share`, "/admin/settings/system"]) {
      await page.goto(url + target);
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByRole("contentinfo")).toHaveCount(0);
      await expect(page.locator("[data-support-card]")).toHaveCount(0);
      expect(await donationLinks(page)).toEqual([]);
    }
  });
});
