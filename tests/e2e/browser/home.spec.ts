import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { admin, client, createEvent, joinAndUpload, uniqueSuffix } from "../helpers";

const SUPPORT_HOSTS = /ko-fi\.com|paypal\.(me|com)|github\.com\/sponsors/;

/** Every link on the page that goes to a donation platform, or is marked as one. */
async function donationLinks(page: Page) {
  return page.locator("a").evaluateAll((links, pattern) => links.filter((a) => new RegExp(pattern).test((a as HTMLAnchorElement).href) || a.hasAttribute("data-support")).map((a) => (a as HTMLAnchorElement).href), SUPPORT_HOSTS.source);
}

test.describe("home page", () => {
  test("presents Guestroll, leads to the admin, and links to the project's support pages", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "Every guest's photos, in one place." })).toBeVisible();
    for (const name of ["Scan, shoot, keep", "Made for the night, and for the morning after", "The album belongs to the hosts", "Install it in one command", "Keep Guestroll free"]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "Open the dashboard" })).toHaveAttribute("href", "/admin");
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/admin");

    // Every screenshot has words for those who can't see it, and a size so nothing shifts.
    const images = page.locator("main img");
    expect(await images.count()).toBeGreaterThanOrEqual(7);
    for (const img of await images.all()) {
      expect((await img.getAttribute("alt"))?.length).toBeGreaterThan(20);
      expect(await img.getAttribute("width")).toBeTruthy();
      expect(await img.getAttribute("height")).toBeTruthy();
    }

    const support = page.locator("#support");
    await expect(support.locator("a[data-support]")).toHaveCount(3);
    expect(await support.locator("a[data-support]").evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href))).toEqual([
      "https://ko-fi.com/achedon12",
      "https://www.paypal.me/achedon12",
      "https://github.com/sponsors/achedon12",
    ]);
    for (const link of await page.locator("a[data-support]").all()) {
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    await expect(page.locator("footer a[data-support]")).toHaveCount(1);

    // Nothing loaded from anywhere else: no font service, no widget, no analytics.
    await page.mouse.wheel(0, 20_000);
    await page.waitForLoadState("networkidle");
    const origin = new URL(page.url()).origin;
    expect(requests.filter((url) => !url.startsWith(origin) && !url.startsWith("data:"))).toEqual([]);
  });

  test("shows nothing of the instance's events", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const name = `Secret party ${uniqueSuffix()}`;
    const event = await createEvent(host, { name, description: "Only for the guests" });
    await joinAndUpload(await client(baseURL!), event.slug, 2);

    const res = await page.goto("/");
    const html = await res!.text();
    for (const leak of [name, event.slug, event.id, "Only for the guests", "/api/media/"]) expect(html).not.toContain(leak);
  });

  test("can be used with the keyboard alone", async ({ page }) => {
    await page.goto("/");
    const reached: string[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      reached.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() ?? ""));
    }
    expect(reached).toContain("Sign in");
    expect(reached).toContain("Open the dashboard");
    await page.getByRole("link", { name: "Open the dashboard" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/admin/);
  });

  test("shows the screenshots in the page's theme", async ({ browser, baseURL }) => {
    for (const [theme, colorScheme, expected] of [
      ["dark", "light", "dashboard-dark"],
      ["light", "dark", "dashboard-light"],
      ["system", "dark", "dashboard-dark"],
      ["system", "light", "dashboard-light"],
    ] as const) {
      const context = await browser.newContext({ colorScheme });
      await context.addCookies([{ name: "gr_theme", value: theme, url: baseURL! }]);
      const page = await context.newPage();
      await page.goto("/");
      const hero = page.locator("main img").first();
      await expect.poll(() => hero.evaluate((img) => (img as HTMLImageElement).currentSrc)).toContain(`/${expected}-`);
      await context.close();
    }
  });

  test("keeps still under reduced motion", async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    const button = page.getByRole("link", { name: "Open the dashboard" });
    await button.hover();
    expect(await button.evaluate((el) => [getComputedStyle(el).translate, getComputedStyle(el).transform])).toEqual(["none", "none"]);
    await context.close();
  });
});

test.describe("guest pages", () => {
  test("never link to donations", async ({ browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: `No ads ${uniqueSuffix()}` });
    const { boothKey } = await (await host.post(`/api/admin/events/${event.id}/booth`)).json();
    const share = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: { label: "All", allowDownload: true, expiresInDays: 0 } })).json();

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await donationLinks(page)).toEqual([]);

    await page.goto(`/e/${event.slug}/booth?key=${boothKey}`);
    expect(await donationLinks(page)).toEqual([]);

    await page.goto(`/g/${share.share.token}`);
    await page.getByLabel("Password", { exact: true }).fill(share.password);
    await page.getByRole("button", { name: "Open the album" }).click();
    await expect(page.getByRole("button", { name: "Download all photos" }).or(page.getByText("No photos in this album yet."))).toBeVisible();
    expect(await donationLinks(page)).toEqual([]);
    await context.close();

    // The live wall, as projected: the hosts' session, the guests' screen.
    const hostContext = await browser.newContext({ storageState: await host.storageState() });
    const wall = await hostContext.newPage();
    await wall.goto(`/admin/events/${event.id}/wall`);
    await expect(wall.getByText(event.name).first()).toBeVisible();
    expect(await donationLinks(wall)).toEqual([]);
    await hostContext.close();
  });
});

/**
 * The opt-outs are read when the server starts: each runs on its own server,
 * started from the same build with other environment variables.
 */
test.describe("home page settings", () => {
  const base = Number(process.env.E2E_PORT ?? 3210);
  const servers: { child: ChildProcess; dir: string }[] = [];

  /** Fails rather than wait on a port another process holds. */
  async function portFree(port: number) {
    await new Promise<void>((resolve, reject) => {
      const probe = net.createServer();
      probe.once("error", () => reject(new Error(`port ${port} is taken: set E2E_PORT so that E2E_PORT+1..+4 are free`)));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
    });
  }

  async function start(port: number, env: Record<string, string>) {
    await portFree(port);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-home-"));
    const child = spawn(process.execPath, ["scripts/start.mjs"], {
      env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", DATA_DIR: dir, ADMIN_PASSWORD: "e2e-admin-password", ADMIN_EMAIL: "host@example.test", SECURE_COOKIES: "false", UPDATE_CHECK: "false", DEFAULT_LOCALE: "en", ...env },
      stdio: ["ignore", "ignore", "pipe"],
    });
    servers.push({ child, dir });
    let stderr = "";
    child.stderr?.on("data", (chunk) => (stderr += chunk));
    let exited: number | null | undefined;
    child.once("exit", (code) => (exited = code));
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i++) {
      if (exited !== undefined) throw new Error(`the server on ${url} exited (${exited}): ${stderr.slice(-500)}`);
      try {
        if ((await fetch(`${url}/api/health`)).ok) return { url, stderr: () => stderr };
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`no server on ${url}`);
  }

  test.afterAll(() => {
    for (const { child, dir } of servers) {
      child.kill();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("HOME_PAGE=minimal keeps the old page, without support links", async ({ page }) => {
    const { url } = await start(base + 1, { HOME_PAGE: "minimal" });
    await page.goto(url + "/");
    await expect(page.getByRole("heading", { level: 1, name: "Every guest's photos, in one place." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to admin" })).toHaveAttribute("href", "/admin");
    await expect(page.locator("main img")).toHaveCount(0);
    expect(await donationLinks(page)).toEqual([]);
  });

  test("SUPPORT_LINKS=off removes every donation link from the showcase", async ({ page }) => {
    const { url } = await start(base + 2, { SUPPORT_LINKS: "off" });
    await page.goto(url + "/");
    await expect(page.getByRole("heading", { level: 2, name: "Install it in one command" })).toBeVisible();
    await expect(page.locator("#support")).toHaveCount(0);
    expect(await donationLinks(page)).toEqual([]);
  });

  test("an invalid support URL is dropped, a valid one replaces the default", async ({ page }) => {
    const { url } = await start(base + 3, {
      SUPPORT_KOFI_URL: "javascript:alert(1)",
      SUPPORT_PAYPAL_URL: "",
      SUPPORT_GITHUB_URL: "https://github.com/sponsors/someone-else",
    });
    await page.goto(url + "/");
    expect(await donationLinks(page)).toEqual(["https://github.com/sponsors/someone-else", "https://github.com/sponsors/someone-else"]);
    expect(await page.content()).not.toContain("javascript:");
  });

  test("an unknown HOME_PAGE keeps the instance up, with the showcase and a warning", async ({ page }) => {
    const server = await start(base + 4, { HOME_PAGE: "bogus" });
    for (const path of ["/api/health", "/admin/login"]) expect((await fetch(server.url + path)).status).toBe(200);
    await page.goto(server.url + "/");
    await expect(page.getByRole("heading", { level: 2, name: "Install it in one command" })).toBeVisible();
    expect(server.stderr()).toContain('HOME_PAGE must be showcase or minimal (got "bogus")');
  });
});
