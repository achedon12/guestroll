import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { signInPage, signInPageAt } from "../adminHelpers";
import { startFakeTracker, type FakeTracker } from "../fakeTracker";
import { admin, createEvent, uniqueSuffix, type CreatedEvent } from "../helpers";

const UMAMI_ID = "4f1d9a3e-0c2b-4d7a-9e51-8a6b2c3d4e5f";
const SITE_IDS = { matomo: "7", plausible: "photos.example.com", umami: UMAMI_ID } as const;
const PROVIDERS = Object.keys(SITE_IDS) as (keyof typeof SITE_IDS)[];

// The fake tracker's certificate is made for the run.
test.use({ ignoreHTTPSErrors: true });

/** The policy's sources for one directive, e.g. connect-src. */
function directive(csp: string | undefined, name: string): string[] {
  const entry = (csp ?? "").split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `));
  return entry ? entry.split(/\s+/).slice(1) : [];
}

async function policy(api: APIRequestContext, pathname: string, headers: Record<string, string> = {}) {
  return (await api.get(pathname, { headers, maxRedirects: 0 })).headers()["content-security-policy"];
}

test.describe("instance analytics", () => {
  let tracker: FakeTracker;
  let host: APIRequestContext;
  let event: CreatedEvent;
  let galleryToken: string;
  let boothKey: string;
  // Everything a page view must never carry.
  let secrets: string[];

  test.beforeAll(async ({ baseURL }) => {
    tracker = await startFakeTracker();
    host = await admin(baseURL!);
    event = await createEvent(host, { name: `Secret wedding ${uniqueSuffix()}` });
    galleryToken = (await (await host.post(`/api/admin/events/${event.id}/shares`, { data: {} })).json()).share.token;
    boothKey = (await (await host.post(`/api/admin/events/${event.id}/booth`)).json()).boothKey;
    secrets = [event.slug, event.id, event.name, galleryToken, boothKey, "table-4", "e2e-admin-password"];
  });

  test.afterAll(async () => {
    // The rest of the suite runs without a tracker.
    await host.put("/api/admin/analytics", { data: { provider: "none" } });
    await tracker.close();
  });

  const configure = async (provider: string, scope: string[]) => {
    const res = await host.put("/api/admin/analytics", { data: { provider, url: tracker.origin, siteId: SITE_IDS[provider as keyof typeof SITE_IDS] ?? "", scope } });
    expect(res.status(), await res.text()).toBe(200);
    tracker.reset();
  };

  /** Opens `pathname`, then the home page (tracked in every test below): its hit proves the page before had time to send one. */
  async function visitThenHome(page: Page, pathname: string) {
    const before = tracker.hits().length;
    await page.goto(pathname);
    await page.waitForLoadState("networkidle");
    await page.goto("/");
    await expect.poll(() => tracker.hits().slice(before).some((hit) => hit.path === "/")).toBe(true);
    return tracker.hits().slice(before, -1);
  }

  /** Nothing any request to the tracker carried (address, headers, body) names the event, a link or a person. */
  function expectNoSecrets() {
    const everything = JSON.stringify(tracker.requests);
    for (const secret of secrets) expect(everything, `"${secret}" reached the tracker`).not.toContain(secret);
    // Neither the query string of the guest page, nor the instance's own pages as a referrer.
    expect(everything).not.toMatch(/at=table/);
    for (const request of tracker.requests) expect(request.headers.referer, request.path).toBeUndefined();
  }

  test("are off by default: no script, no request, the usual policy", async ({ page, request }) => {
    expect(await (await host.get("/api/admin/analytics")).json()).toEqual({ source: "none", provider: "none", url: "", siteId: "", scope: ["home"] });
    const csp = await policy(request, "/");
    expect(directive(csp, "connect-src")).toEqual(["'self'"]);
    expect(directive(csp, "script-src").filter((s) => !s.startsWith("'nonce-"))).toEqual(["'self'", "'strict-dynamic'"]);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(await page.locator("script[src^='https://']").count()).toBe(0);
    expect(tracker.requests).toEqual([]);
  });

  for (const provider of PROVIDERS) {
    test(`${provider}: only the pages in scope, under placeholder addresses`, async ({ page, baseURL }) => {
      await configure(provider, ["home"]);

      // The home page, with an outside referrer reduced to its origin.
      await page.goto("/", { referer: "https://mail.example.org/inbox/42?token=abc" });
      await expect.poll(() => tracker.hits().length).toBe(1);
      expect(tracker.hits()[0]).toMatchObject({ provider, site: SITE_IDS[provider], path: "/", referrer: "https://mail.example.org/" });
      if (provider !== "plausible") expect(tracker.hits()[0].title).toBe("Guestroll – home");
      expect(tracker.scripts()).toEqual(provider === "plausible" ? [] : [provider === "matomo" ? "/matomo.js" : "/script.js"]);

      // Admin and guest pages are out of scope.
      await signInPage(page, baseURL!);
      expect(await visitThenHome(page, "/admin")).toEqual([]);
      expect(await visitThenHome(page, `/e/${event.slug}?at=table-4`)).toEqual([]);
      expect(await visitThenHome(page, `/g/${galleryToken}`)).toEqual([]);

      // Everything in scope.
      await configure(provider, ["home", "admin", "guest"]);
      expect((await visitThenHome(page, "/admin")).map((hit) => [hit.path, hit.title])).toEqual([["/admin", provider === "plausible" ? undefined : "Guestroll – admin"]]);
      // A client-side navigation is a page view too.
      tracker.reset();
      await page.goto(`/admin/events/${event.id}`);
      await page.getByRole("link", { name: "Events", exact: true }).first().click();
      await expect(page).toHaveURL(/\/admin\/events$/);
      await expect.poll(() => tracker.hits().map((hit) => hit.path)).toEqual(["/admin/events/:id", "/admin/events"]);
      expect(tracker.hits().every((hit) => hit.referrer === "")).toBe(true);

      const guest = await visitThenHome(page, `/e/${event.slug}?at=table-4#photo`);
      expect(guest.map((hit) => [hit.path, hit.title])).toEqual([["/e/:event", provider === "plausible" ? undefined : "Guestroll – event"]]);
      const gallery = await visitThenHome(page, `/g/${galleryToken}`);
      expect(gallery.map((hit) => [hit.path, hit.title])).toEqual([["/g/:link", provider === "plausible" ? undefined : "Guestroll – gallery"]]);

      // The booth and the live wall never load the tracker, even with every page in scope.
      for (const pathname of [`/e/${event.slug}/booth?key=${boothKey}`, `/admin/events/${event.id}/wall`]) {
        tracker.reset();
        await page.goto(pathname);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(500);
        expect(tracker.requests, pathname).toEqual([]);
        expect(await page.locator("script[src*='127.0.0.1']").count(), pathname).toBe(0);
      }

      expectNoSecrets();
    });
  }

  test("the policy names the tracker only when it is on, and only where it may load", async ({ request }) => {
    await configure("matomo", ["home", "admin"]);
    let csp = await policy(request, "/");
    expect(directive(csp, "script-src")).toContain(tracker.origin);
    expect(directive(csp, "connect-src")).toEqual(["'self'", tracker.origin]);
    // Everything else as before.
    expect(directive(csp, "img-src")).toEqual(["'self'", "blob:", "data:"]);
    expect(directive(csp, "default-src")).toEqual(["'self'"]);
    // Not on guest pages out of scope, the booth, the wall or an invitation.
    for (const pathname of [`/e/${event.slug}`, `/g/${galleryToken}`, `/e/${event.slug}/booth?key=${boothKey}`, `/admin/events/${event.id}/wall`, "/admin/invite/whatever"]) {
      expect(await policy(request, pathname), pathname).not.toContain(tracker.origin);
    }
    // Not for a visitor who sends Do Not Track or Global Privacy Control.
    expect(await policy(request, "/", { DNT: "1" })).not.toContain(tracker.origin);
    expect(await policy(request, "/", { "Sec-GPC": "1" })).not.toContain(tracker.origin);

    // Plausible loads no script: only connect-src names it.
    await configure("plausible", ["home"]);
    csp = await policy(request, "/");
    expect(directive(csp, "script-src")).not.toContain(tracker.origin);
    expect(directive(csp, "connect-src")).toEqual(["'self'", tracker.origin]);

    await configure("none", []);
    csp = await policy(request, "/");
    expect(csp).not.toContain(tracker.origin);
    expect(directive(csp, "connect-src")).toEqual(["'self'"]);
  });

  test("a visitor who asks not to be tracked is not", async ({ browser, baseURL }) => {
    await configure("umami", ["home"]);
    // The header: nothing in the page at all.
    const dnt = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, extraHTTPHeaders: { DNT: "1" } });
    await (await dnt.newPage()).goto("/");
    // The browser setting only (no header): the page loads nothing either.
    const gpc = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
    await gpc.addInitScript(() => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true }));
    const page = await gpc.newPage();
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    expect(tracker.requests).toEqual([]);
    await dnt.close();
    await gpc.close();
  });

  test("the System settings refuse invalid values with a message, then save", async ({ page, baseURL }) => {
    await configure("none", []);
    await signInPage(page, baseURL!);
    await page.goto("/admin/settings/system");
    const section = page.locator("#analytics");
    await section.getByLabel("Tracker", { exact: true }).selectOption("matomo");
    await section.getByLabel("Tracker address").fill("http://stats.example.com");
    await section.getByLabel("Site ID").fill("abc");
    await section.getByRole("button", { name: "Save" }).click();
    await expect(section.getByText("Use an https:// address.")).toBeVisible();
    await expect(section.getByText("Matomo's site ID is a number, e.g. 1.")).toBeVisible();
    expect((await (await host.get("/api/admin/analytics")).json()).provider).toBe("none");

    await section.getByLabel("Tracker address").fill(`${tracker.origin}/`);
    await section.getByLabel("Site ID").fill("7");
    await section.getByRole("switch", { name: "Admin pages" }).click();
    await section.getByRole("button", { name: "Save" }).click();
    await expect(section.getByText("Saved")).toBeVisible();
    expect(await (await host.get("/api/admin/analytics")).json()).toEqual({ source: "admin", provider: "matomo", url: tracker.origin, siteId: "7", scope: ["home", "admin"] });

    // Through the API too: an owner-only route, every field checked.
    const errors = await host.put("/api/admin/analytics", { data: { provider: "umami", url: "https://a.example/script.js", siteId: "7", scope: ["booth"] } });
    expect(errors.status()).toBe(400);
    expect((await errors.json()).details).toEqual({ url: "base", siteId: "invalid", scope: "invalid" });
    expect((await host.put("/api/admin/analytics", { data: { provider: "google", url: "https://a.example", siteId: "G-1" } })).status()).toBe(400);
    expect((await host.put("/api/admin/analytics", { data: "matomo" })).status()).toBe(400);
  });
});

/** A server of its own, started with analytics in its environment; waits for it to stop on `stop()`. */
async function spawnServer(offset: number, env: Record<string, string>) {
  const port = Number(process.env.E2E_PORT ?? 3210) + offset;
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", () => reject(new Error(`port ${port} is taken: set E2E_PORT so that E2E_PORT+${offset} is free`)));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-analytics-"));
  const child: ChildProcess = spawn(process.execPath, ["scripts/start.mjs"], {
    env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", DATA_DIR: dir, ADMIN_PASSWORD: "e2e-admin-password", ADMIN_EMAIL: "host@example.test", SECURE_COOKIES: "false", UPDATE_CHECK: "false", DEFAULT_LOCALE: "en", ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk) => (stderr += chunk));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  const stop = async () => {
    if (child.exitCode === null) child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { url: `http://127.0.0.1:${port}`, exited, stderr: () => stderr, stop };
}

test.describe("analytics set by the environment", () => {
  let tracker: FakeTracker;
  test.beforeAll(async () => {
    tracker = await startFakeTracker();
  });
  test.afterAll(() => tracker.close());

  test("win over the admin, which shows them read-only", async ({ page }) => {
    const server = await spawnServer(5, { ANALYTICS_PROVIDER: "umami", ANALYTICS_URL: tracker.origin, ANALYTICS_SITE_ID: UMAMI_ID.toUpperCase(), ANALYTICS_SCOPE: " admin , home " });
    try {
      await expect.poll(() => fetch(`${server.url}/api/health`).then((r) => r.ok).catch(() => false), { timeout: 30_000 }).toBe(true);
      await signInPageAt(page, server.url);
      await page.goto(`${server.url}/admin/settings/system`);
      const section = page.locator("#analytics");
      await expect(section.getByText("Set by the ANALYTICS_* environment variables")).toBeVisible();
      await expect(section.getByLabel("Tracker", { exact: true })).toBeDisabled();
      await expect(section.getByLabel("Website ID")).toHaveValue(UMAMI_ID);
      await expect(section.getByRole("button", { name: "Save" })).toHaveCount(0);
      await expect.poll(() => tracker.hits().map((hit) => hit.path)).toContain("/admin/settings/system");

      const res = await page.request.put(`${server.url}/api/admin/analytics`, { data: { provider: "none" }, headers: { Origin: server.url } });
      expect(res.status()).toBe(403);
      const csp = (await page.request.get(`${server.url}/`)).headers()["content-security-policy"];
      expect(directive(csp, "connect-src")).toEqual(["'self'", tracker.origin]);
    } finally {
      await server.stop();
    }
  });

  test("an invalid value stops the server at startup, naming the variable", async () => {
    const server = await spawnServer(6, { ANALYTICS_PROVIDER: "matomo", ANALYTICS_URL: "http://stats.example.com", ANALYTICS_SITE_ID: "1" });
    try {
      expect(await server.exited).toBe(1);
      expect(server.stderr()).toContain("[config] ANALYTICS_URL must be the tracker's https:// base address");
    } finally {
      await server.stop();
    }
  });

  test("so does a stray variable without a provider", async () => {
    const server = await spawnServer(6, { ANALYTICS_SITE_ID: "1" });
    try {
      expect(await server.exited).toBe(1);
      expect(server.stderr()).toContain("[config] ANALYTICS_SITE_ID is set but ANALYTICS_PROVIDER is not");
    } finally {
      await server.stop();
    }
  });
});
