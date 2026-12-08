import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, photo } from "./helpers";

/**
 * A server of its own, from the same build, on `E2E_PORT + offset` with an
 * empty data folder: for settings read at startup, or counts that must not see
 * what other tests left behind. Call `stop()` in `afterAll`.
 */
export async function startServer(offset: number, env: Record<string, string> = {}) {
  const port = Number(process.env.E2E_PORT ?? 3210) + offset;
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", () => reject(new Error(`port ${port} is taken: set E2E_PORT so that E2E_PORT+${offset} is free`)));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guestroll-server-"));
  const child = spawn(process.execPath, ["scripts/start.mjs"], {
    env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", DATA_DIR: dir, ADMIN_PASSWORD, ADMIN_EMAIL, SECURE_COOKIES: "false", UPDATE_CHECK: "false", DEFAULT_LOCALE: "en", ...env },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const url = `http://127.0.0.1:${port}`;
  const stop = () => {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    await expect.poll(() => fetch(`${url}/api/health`).then((r) => r.ok).catch(() => false), { timeout: 30_000 }).toBe(true);
  } catch (error) {
    stop();
    throw error;
  }
  return { url, stop };
}

/** Signs the page in on another server than the suite's (`startServer`). */
export async function signInPageAt(page: Page, url: string, credentials: { email?: string; password?: string } = {}) {
  const res = await page.request.post(`${url}/api/admin/login`, { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, ...credentials }, headers: { Origin: url } });
  expect(res.ok()).toBe(true);
}

/** Imports `count` photos as the hosts, `parallel` at a time: parallel imports often share a millisecond. */
export async function importPhotos(host: APIRequestContext, eventId: string, count: number, parallel = 15): Promise<string[]> {
  const ids: string[] = [];
  const one = async (): Promise<void> => {
    const res = await host.post(`/api/admin/events/${eventId}/photos/import`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } });
    // The image queue is bounded: wait and retry, as the import button does.
    if (res.status() === 429) {
      await new Promise((r) => setTimeout(r, 500));
      return one();
    }
    expect(res.status()).toBe(201);
    ids.push((await res.json()).photo.id);
  };
  for (let i = 0; i < count; i += parallel) await Promise.all(Array.from({ length: Math.min(parallel, count - i) }, one));
  return ids;
}

/** Signs the page in through the API: faster than the form, for tests about something else. */
export async function signInPage(page: Page, baseURL: string, cookies: { locale?: string; theme?: string } = {}) {
  const host = new URL(baseURL).hostname;
  const extra = [
    ...(cookies.locale ? [{ name: "gr_locale", value: cookies.locale, domain: host, path: "/" }] : []),
    ...(cookies.theme ? [{ name: "gr_theme", value: cookies.theme, domain: host, path: "/" }] : []),
  ];
  if (extra.length) await page.context().addCookies(extra);
  const res = await page.request.post("/api/admin/login", { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }, headers: { Origin: baseURL } });
  expect(res.ok()).toBe(true);
}
