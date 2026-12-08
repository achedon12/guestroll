import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { messages } from "../../../src/lib/i18n/messages";
import { signInPage, signInPageAt } from "../adminHelpers";
import { startFakeStatsReceiver, type FakeStatsReceiver } from "../fakeStatsReceiver";
import { admin, ADMIN_PASSWORD, client, createEvent, signIn } from "../helpers";

const VERSION = (JSON.parse(fs.readFileSync("package.json", "utf8")) as { version: string }).version;
const ARCH = process.arch === "x64" ? "amd64" : process.arch === "arm64" ? "arm64" : "other";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Set by playwright.config.ts for the suite's server: nothing listens there.
const NO_STATS_URL = "https://127.0.0.1:9";
// The first scheduler tick runs 5 s after start, then every second here; the first ping waits up to 30 s more.
const PING_TIMEOUT = 60_000;

const LOCALES = ["en", "fr", "it", "es", "de"] as const;

async function newOrganizer(host: APIRequestContext, baseURL: string) {
  const { password, account } = await (await host.post("/api/admin/accounts", { data: { username: `st${Date.now()}`, role: "organizer" } })).json();
  return signIn(baseURL, account.username, password);
}

test.describe("anonymous statistics on the suite's server", () => {
  test("are off by default, for owners only, and strictly checked", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    expect(await (await host.get("/api/admin/anonymous-stats")).json()).toEqual({
      source: "none",
      enabled: false,
      instance: null,
      url: `${NO_STATS_URL}/v1/ping`,
      userAgent: `guestroll/${VERSION}`,
      version: VERSION,
      arch: ARCH,
    });

    const organizer = await newOrganizer(host, baseURL!);
    expect((await organizer.get("/api/admin/anonymous-stats")).status()).toBe(403);
    expect((await organizer.put("/api/admin/anonymous-stats", { data: { enabled: true } })).status()).toBe(403);
    expect((await organizer.post("/api/admin/anonymous-stats/dismiss")).status()).toBe(403);
    const anonymous = await client(baseURL!);
    expect((await anonymous.get("/api/admin/anonymous-stats")).status()).toBe(401);
    expect((await anonymous.put("/api/admin/anonymous-stats", { data: { enabled: true } })).status()).toBe(401);

    for (const data of [{ enabled: "true" }, { enabled: 1 }, { enabled: null }, {}, [true], "true"]) {
      const res = await host.put("/api/admin/anonymous-stats", { data });
      expect(res.status(), JSON.stringify(data)).toBe(400);
    }
    for (const raw of ["{", '{"__proto__":{"enabled":true}}', '{"constructor":{"prototype":{"enabled":true}}}', "x".repeat(1_000_000)]) {
      expect((await host.put("/api/admin/anonymous-stats", { data: raw, headers: { "Content-Type": "application/json" } })).status(), raw.slice(0, 40)).toBe(400);
    }
    // A cross-site request is refused before anything else.
    const crossSite = await host.put("/api/admin/anonymous-stats", { data: { enabled: true }, headers: { Origin: "https://evil.example" } });
    expect(crossSite.status()).toBe(403);
    expect((await (await host.get("/api/admin/anonymous-stats")).json()).enabled).toBe(false);
  });

  for (const locale of LOCALES) {
    test(`the System section reads in ${locale}, off, with the exact request`, async ({ page, baseURL }) => {
      const m = messages[locale].admin.anonymousStats;
      await signInPage(page, baseURL!, { locale });
      await page.goto("/admin/settings/system");
      const section = page.locator("#anonymous-stats");
      await expect(section.getByRole("heading", { name: m.title })).toBeVisible();
      await expect(section.getByRole("switch", { name: m.share })).toHaveAttribute("aria-checked", "false");
      await expect(section.getByRole("switch", { name: m.share })).toBeEnabled();
      await expect(section.getByText(m.receiver)).toBeVisible();
      await expect(section.locator("[data-stats-preview]")).toHaveText(
        `POST ${NO_STATS_URL}/v1/ping\nContent-Type: application/json\nUser-Agent: guestroll/${VERSION}\n\n${JSON.stringify({ instance: m.newId, version: VERSION, arch: ARCH })}`,
      );
    });
  }
});

/** A server of its own on E2E_PORT+7, with stderr kept and a stop that waits for the exit. */
async function spawnServer(env: Record<string, string>) {
  const port = Number(process.env.E2E_PORT ?? 3210) + 7;
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", () => reject(new Error(`port ${port} is taken: set E2E_PORT so that E2E_PORT+7 is free`)));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-stats-server-"));
  const child = spawn(process.execPath, ["scripts/start.mjs"], {
    env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", DATA_DIR: dir, ADMIN_PASSWORD, SECURE_COOKIES: "false", UPDATE_CHECK: "false", DEFAULT_LOCALE: "en", SCHEDULER_INTERVAL_SECONDS: "1", ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk) => (stderr += chunk));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode === null) child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const ready = async () => {
    try {
      await expect.poll(() => fetch(`${url}/api/health`).then((r) => r.ok).catch(() => false), { timeout: 30_000 }).toBe(true);
    } catch (error) {
      await stop();
      throw error;
    }
  };
  return { url, exited, stderr: () => stderr, stop, ready };
}

type Server = Awaited<ReturnType<typeof spawnServer>>;

/** Waits long enough for several scheduler ticks, then checks the receiver still has `count` requests. */
async function expectStill(receiver: FakeStatsReceiver, count: number, ms = 8_000) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  expect(receiver.requests).toHaveLength(count);
}

/** The request the receiver got must be exactly the documented ping, with this id. */
function expectPing(receiver: FakeStatsReceiver, index: number, instance: string) {
  const request = receiver.requests[index];
  expect(request.method).toBe("POST");
  expect(request.path).toBe("/v1/ping");
  expect(request.headers["content-type"]).toBe("application/json");
  expect(request.headers["user-agent"]).toBe(`guestroll/${VERSION}`);
  expect(request.headers.cookie).toBeUndefined();
  expect(request.headers.authorization).toBeUndefined();
  expect(request.headers.referer).toBeUndefined();
  expect(request.headers["x-forwarded-for"]).toBeUndefined();
  expect(request.body).toBe(JSON.stringify({ instance, version: VERSION, arch: ARCH }));
  expect(receiver.valid(request)).toBe(true);
}

test.describe("anonymous statistics sent to a receiver", () => {
  let receiver: FakeStatsReceiver;
  let server: Server | undefined;
  test.beforeAll(async () => {
    receiver = await startFakeStatsReceiver();
  });
  test.afterEach(async () => {
    await server?.stop();
    server = undefined;
    receiver.requests.splice(0);
  });
  test.afterAll(() => receiver.close());

  const dashboardCard = (page: Page) => page.locator("[data-stats-card]");

  test("nothing by default; the card turns it on: one exact ping; off deletes the id; on again makes a new one", async ({ page }) => {
    test.setTimeout(240_000);
    server = await spawnServer(receiver.env);
    await server.ready();
    const host = await admin(server.url);
    await createEvent(host);

    // Off by default: ticks run, nothing leaves.
    await expectStill(receiver, 0);

    // The card, for owners, until answered.
    await signInPageAt(page, server.url);
    await page.goto(`${server.url}/admin`);
    const m = messages.en.admin.anonymousStats;
    await expect(dashboardCard(page).getByRole("heading", { name: m.cardTitle })).toBeVisible();
    await expect(dashboardCard(page).getByRole("link", { name: m.cardDetails })).toHaveAttribute("href", "/admin/settings/system#anonymous-stats");
    await page.reload();
    await expect(dashboardCard(page)).toBeVisible();
    await dashboardCard(page).getByRole("button", { name: m.share }).click();
    await expect(dashboardCard(page).getByRole("status")).toHaveText(m.cardThanks);

    const on = await (await host.get("/api/admin/anonymous-stats")).json();
    expect(on).toMatchObject({ source: "admin", enabled: true, url: `${receiver.origin}/v1/ping` });
    expect(on.instance).toMatch(UUID_V4);
    await expect.poll(() => receiver.requests.length, { timeout: PING_TIMEOUT }).toBe(1);
    expectPing(receiver, 0, on.instance);
    // Once a day: the next ticks send nothing more.
    await expectStill(receiver, 1);
    // Answered: the card never comes back.
    await page.reload();
    await expect(page.getByRole("heading", { name: messages.en.admin.dashboard })).toBeVisible();
    await expect(dashboardCard(page)).toHaveCount(0);

    // Off in the System settings: the id is deleted, nothing more is sent.
    await page.goto(`${server.url}/admin/settings/system#anonymous-stats`);
    const section = page.locator("#anonymous-stats");
    await expect(section.locator("[data-stats-preview]")).toContainText(on.instance);
    await section.getByRole("switch", { name: m.share }).click();
    await expect(section.getByText(m.turnedOff)).toBeVisible();
    await expect(section.getByRole("switch", { name: m.share })).toHaveAttribute("aria-checked", "false");
    await expect(section.locator("[data-stats-preview]")).not.toContainText(on.instance);
    expect(await (await host.get("/api/admin/anonymous-stats")).json()).toMatchObject({ source: "none", enabled: false, instance: null });
    await expectStill(receiver, 1);
    await page.goto(`${server.url}/admin`);
    await expect(page.getByRole("heading", { name: messages.en.admin.dashboard })).toBeVisible();
    await expect(dashboardCard(page)).toHaveCount(0);

    // On again: a new id, and its own ping.
    await page.goto(`${server.url}/admin/settings/system`);
    await section.getByRole("switch", { name: m.share }).click();
    await expect(section.getByText(m.turnedOn)).toBeVisible();
    const again = await (await host.get("/api/admin/anonymous-stats")).json();
    expect(again.instance).toMatch(UUID_V4);
    expect(again.instance).not.toBe(on.instance);
    await expect(section.locator("[data-stats-preview]")).toContainText(again.instance);
    await expect.poll(() => receiver.requests.length, { timeout: PING_TIMEOUT }).toBe(2);
    expectPing(receiver, 1, again.instance);
  });

  test("\"No thanks\" hides the card for good, in every browser; organizers never see it", async ({ page, browser }) => {
    test.setTimeout(120_000);
    server = await spawnServer(receiver.env);
    await server.ready();
    const host = await admin(server.url);
    const event = await createEvent(host);
    expect(event.id).toBeTruthy();
    const { password, account } = await (await host.post("/api/admin/accounts", { data: { username: `st${Date.now()}`, role: "organizer" } })).json();
    expect((await (await signIn(server.url, account.username, password)).get("/api/admin/anonymous-stats")).status()).toBe(403);
    // An organizer's dashboard never has the card.
    await signInPageAt(page, server.url, { username: account.username, password });
    await page.goto(`${server.url}/admin`);
    await expect(page.getByRole("heading", { name: messages.en.admin.dashboard })).toBeVisible();
    await expect(dashboardCard(page)).toHaveCount(0);
    await page.context().clearCookies();

    await signInPageAt(page, server.url);
    await page.goto(`${server.url}/admin`);
    const m = messages.en.admin.anonymousStats;
    await dashboardCard(page).getByRole("button", { name: m.noThanks }).click();
    await expect(dashboardCard(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: messages.en.admin.dashboard })).toBeVisible();
    await expect(dashboardCard(page)).toHaveCount(0);
    // Stored on the server: another browser doesn't see it either.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signInPageAt(otherPage, server.url);
    await otherPage.goto(`${server.url}/admin`);
    await expect(otherPage.getByRole("heading", { name: messages.en.admin.dashboard })).toBeVisible();
    await expect(dashboardCard(otherPage)).toHaveCount(0);
    await other.close();

    expect((await (await host.get("/api/admin/anonymous-stats")).json()).enabled).toBe(false);
    await expectStill(receiver, 0, 3_000);

    // A double click (or two tabs) turning it on makes one id, not two.
    const answers = await Promise.all([1, 2, 3].map(() => host.put("/api/admin/anonymous-stats", { data: { enabled: true } }).then((r) => r.json())));
    expect(new Set(answers.map((a) => a.instance)).size).toBe(1);
    expect(answers[0].instance).toMatch(UUID_V4);
  });

  test("ANONYMOUS_STATS=true wins: a ping without anyone asking, the form read-only, no card", async ({ page }) => {
    test.setTimeout(120_000);
    server = await spawnServer({ ...receiver.env, ANONYMOUS_STATS: "true" });
    await server.ready();
    const host = await admin(server.url);
    await createEvent(host);
    await expect.poll(() => receiver.requests.length, { timeout: PING_TIMEOUT }).toBe(1);
    const state = await (await host.get("/api/admin/anonymous-stats")).json();
    expect(state).toMatchObject({ source: "env", enabled: true });
    expectPing(receiver, 0, state.instance);

    const m = messages.en.admin.anonymousStats;
    await signInPageAt(page, server.url);
    await page.goto(`${server.url}/admin/settings/system`);
    const section = page.locator("#anonymous-stats");
    await expect(section.getByText(m.fromEnv)).toBeVisible();
    await expect(section.getByRole("switch", { name: m.share })).toBeDisabled();
    await expect(section.getByRole("switch", { name: m.share })).toHaveAttribute("aria-checked", "true");
    const res = await host.put("/api/admin/anonymous-stats", { data: { enabled: false } });
    expect(res.status()).toBe(403);
    expect((await res.json()).details).toEqual({ anonymousStats: "env" });
    await page.goto(`${server.url}/admin`);
    await expect(page.getByRole("heading", { name: messages.en.admin.dashboard })).toBeVisible();
    await expect(dashboardCard(page)).toHaveCount(0);
    await expectStill(receiver, 1, 3_000);
  });

  test("ANONYMOUS_STATS=false wins: nothing sent, the form read-only and off", async ({ page }) => {
    test.setTimeout(120_000);
    server = await spawnServer({ ...receiver.env, ANONYMOUS_STATS: "false" });
    await server.ready();
    const host = await admin(server.url);
    expect((await host.put("/api/admin/anonymous-stats", { data: { enabled: true } })).status()).toBe(403);
    expect(await (await host.get("/api/admin/anonymous-stats")).json()).toMatchObject({ source: "env", enabled: false, instance: null });
    const m = messages.en.admin.anonymousStats;
    await signInPageAt(page, server.url);
    await page.goto(`${server.url}/admin/settings/system`);
    const section = page.locator("#anonymous-stats");
    await expect(section.getByText(m.fromEnv)).toBeVisible();
    await expect(section.getByRole("switch", { name: m.share })).toBeDisabled();
    await expect(section.getByRole("switch", { name: m.share })).toHaveAttribute("aria-checked", "false");
    await expectStill(receiver, 0);
  });

  for (const [env, line] of [
    [{ ANONYMOUS_STATS: "maybe" }, '[config] ANONYMOUS_STATS must be true or false (got "maybe")'],
    [{ STATS_URL: "http://stats.example.com" }, "[config] STATS_URL must be an https:// address"],
  ] as const) {
    test(`an invalid value stops the server at startup: ${Object.keys(env)[0]}`, async () => {
      server = await spawnServer({ ...env });
      expect(await server.exited).toBe(1);
      expect(server.stderr()).toContain(line);
      expect(receiver.requests).toEqual([]);
    });
  }

  test("never in a public demo, even with ANONYMOUS_STATS=true", async () => {
    test.setTimeout(120_000);
    server = await spawnServer({ ...receiver.env, ANONYMOUS_STATS: "true", DEMO_MODE: "true" });
    await server.ready();
    const host = await admin(server.url);
    expect((await host.get("/api/admin/anonymous-stats")).status()).toBe(403);
    await expectStill(receiver, 0);
  });
});
