import fs from "node:fs";
import path from "node:path";
import { expect, request, test, type APIRequestContext, type Browser } from "@playwright/test";
import { startServer } from "../adminHelpers";
import { ADMIN_EMAIL, ADMIN_PASSWORD, uniqueSuffix } from "../helpers";

// Public-domain official portraits (see tests/fixtures/faces/README.md).
const portrait = (name: string) => path.join(__dirname, "../../fixtures/faces", `${name}.jpg`);
// Captures for a person to look at, when asked (SHOTS_DIR): not part of the checks.
const SHOTS = process.env.SHOTS_DIR;

let server: Awaited<ReturnType<typeof startServer>>;
test.beforeAll(async () => {
  server = await startServer(2, { FACE_SEARCH: "true" });
});
test.afterAll(() => server?.stop());

async function api(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: server.url, extraHTTPHeaders: { Origin: server.url } });
}

/** An event with the search on, a photo of Biden and one of Pence, both analysed. */
async function eventWithFaces(): Promise<{ slug: string; id: string }> {
  const host = await api();
  expect((await host.post("/api/admin/login", { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } })).ok()).toBe(true);
  const { event } = await (await host.post("/api/admin/events", { data: { name: `Faces ${uniqueSuffix()}`, sharedAlbum: "during", askGuestName: false } })).json();
  await host.put(`/api/admin/events/${event.id}/faces`, { data: { enabled: true, acknowledged: true } });
  const guest = await api();
  await guest.post(`/api/e/${event.slug}/join`);
  for (const name of ["biden-2013", "pence-2017"]) {
    const res = await guest.post(`/api/e/${event.slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: fs.readFileSync(portrait(name)) } } });
    expect(res.status()).toBe(201);
  }
  await expect
    .poll(async () => (await (await host.get(`/api/admin/events/${event.id}/faces`)).json()).status.indexed, { timeout: 30_000 })
    .toBe(2);
  return event;
}

async function phone(browser: Browser, theme: "light" | "dark" = "light") {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addCookies([{ name: "gr_theme", value: theme, url: server.url }]);
  return context.newPage();
}

test.describe("find my photos, as a guest", () => {
  test("consent, then a selfie, then the photos the guest is in", async ({ browser }) => {
    const event = await eventWithFaces();
    const page = await phone(browser);
    await page.goto(`${server.url}/e/${event.slug}`);
    await expect(page.getByRole("heading", { name: "Find photos of me" })).toBeVisible();
    await page.getByRole("button", { name: "Find my photos" }).click();

    const dialog = page.getByRole("dialog", { name: "Find photos of me" });
    await expect(dialog.getByText("neither your selfie nor its description is kept")).toBeVisible();
    await expect(dialog.getByText("deleted 7 days after the event at the latest")).toBeVisible();
    const consent = dialog.getByRole("checkbox", { name: "I agree that my selfie is analysed to find the photos I appear in." });
    // Never ticked in advance.
    await expect(consent).not.toBeChecked();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/guest-consent-390-light.png` });

    // Without the box, the camera doesn't even open.
    let chooserOpened = false;
    page.on("filechooser", () => (chooserOpened = true));
    await dialog.getByRole("button", { name: "Take a selfie" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Tick the box first if you agree.");
    await expect(consent).toBeFocused();
    expect(chooserOpened).toBe(false);

    await consent.check();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Take a selfie" }).click()]);
    expect(await chooser.element().getAttribute("capture")).toBe("user");
    await chooser.setFiles(portrait("biden-2021"));

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "1 photo of you" })).toBeVisible();
    await expect(page.locator("ul li img")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/guest-results-390-light.png`, fullPage: true });
    // The photo opens like any other.
    await page.locator("ul li button").first().click();
    await expect(page.getByRole("dialog").locator("img").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("tab", { name: "The whole album" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("ul li img")).toHaveCount(2);
  });

  test("saying no sends nothing and changes nothing else", async ({ browser }) => {
    const event = await eventWithFaces();
    const page = await phone(browser, "dark");
    const searches: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.endsWith("/faces")) searches.push(r.url());
    });
    await page.goto(`${server.url}/e/${event.slug}`);
    await page.getByRole("button", { name: "Find my photos" }).click();
    const dialog = page.getByRole("dialog", { name: "Find photos of me" });
    await expect(dialog).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/guest-consent-390-dark.png` });
    await dialog.getByRole("button", { name: "Not now" }).click();
    await expect(dialog).toBeHidden();
    expect(searches).toEqual([]);

    // The album and the camera are all there, as before.
    await page.getByRole("tab", { name: "The whole album" }).click();
    await expect(page.locator("ul li img")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Take a photo" })).toBeVisible();
    // Ticked, then closed with Escape: still nothing sent.
    await page.getByRole("button", { name: "Find my photos" }).click();
    await dialog.getByRole("checkbox").check();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(searches).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/guest-album-390-dark.png`, fullPage: true });
  });

  test("a selfie with nobody in it says so, and a new one can be tried", async ({ browser }) => {
    const event = await eventWithFaces();
    const page = await phone(browser);
    await page.goto(`${server.url}/e/${event.slug}`);
    await page.getByRole("button", { name: "Find my photos" }).click();
    const dialog = page.getByRole("dialog", { name: "Find photos of me" });
    await dialog.getByRole("checkbox").check();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Take a selfie" }).click()]);
    await chooser.setFiles({ name: "wall.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });
    await expect(dialog.getByRole("alert")).toHaveText("No face found. Try again facing the camera, in good light.");
    await expect(dialog.getByRole("button", { name: "Take a selfie" })).toBeEnabled();
  });

  test("desktop, light and dark", async ({ browser }) => {
    test.skip(!SHOTS, "captures only");
    const event = await eventWithFaces();
    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addCookies([{ name: "gr_theme", value: theme, url: server.url }]);
      const page = await context.newPage();
      await page.goto(`${server.url}/e/${event.slug}`);
      await page.screenshot({ path: `${SHOTS}/guest-card-1440-${theme}.png`, fullPage: true });
      await page.getByRole("button", { name: "Find my photos" }).click();
      await page.getByRole("dialog").getByRole("checkbox").check();
      await page.screenshot({ path: `${SHOTS}/guest-consent-1440-${theme}.png` });
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Take a selfie" }).click()]);
      await chooser.setFiles(portrait("biden-2021"));
      await expect(page.getByRole("heading", { name: "1 photo of you" })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/guest-results-1440-${theme}.png`, fullPage: true });
      await context.close();
    }
  });
});
