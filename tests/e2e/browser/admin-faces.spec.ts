import { expect, test } from "@playwright/test";
import { signInPage, signInPageAt, startServer } from "../adminHelpers";
import { admin, createEvent, uniqueSuffix } from "../helpers";

// Captures for a person to look at, when asked (SHOTS_DIR): not part of the checks.
const SHOTS = process.env.SHOTS_DIR;

test.describe("find my photos, as the hosts", () => {
  test("hidden where the instance doesn't allow it", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=settings`);
    await expect(page.locator("fieldset#after")).toBeVisible();
    await expect(page.locator("#faces")).toHaveCount(0);
  });

  test.describe("on an instance that allows it", () => {
    let server: Awaited<ReturnType<typeof startServer>>;
    test.beforeAll(async () => {
      server = await startServer(1, { FACE_SEARCH: "true", FACE_SEARCH_KEEP_DAYS: "3" });
    });
    test.afterAll(() => server?.stop());

    test("off by default; on only once the hosts acknowledge their duties; off deletes", async ({ page }) => {
      await signInPageAt(page, server.url);
      const name = `Wedding ${uniqueSuffix()}`;
      const created = await page.request.post(`${server.url}/api/admin/events`, { data: { name, sharedAlbum: "during" }, headers: { Origin: server.url } });
      const { event } = await created.json();
      await page.goto(`${server.url}/admin/events/${event.id}?tab=settings`);

      const section = page.locator("section#faces");
      await expect(section.getByRole("heading", { name: "Find my photos" })).toBeVisible();
      await expect(section.getByText("Off. Guests don't see it, and no face is analysed.")).toBeVisible();
      await section.getByRole("button", { name: "Turn on…" }).click();
      await expect(section.getByRole("heading", { name: "Faces are biometric data" })).toBeVisible();
      await expect(section.getByText("deleted 3 days after the event ends")).toBeVisible();
      const ack = section.getByRole("checkbox", { name: "I have informed the guests, and I take responsibility for their consent." });
      await expect(ack).not.toBeChecked();
      await section.getByRole("button", { name: "Turn on", exact: true }).click();
      await expect(section.getByRole("alert")).toBeVisible();
      if (SHOTS) await section.screenshot({ path: `${SHOTS}/admin-warning-1440-light.png` });
      await ack.check();
      await section.getByRole("button", { name: "Turn on", exact: true }).click();
      await expect(section.getByText("On.", { exact: true })).toBeVisible();
      await expect(section.getByText("0 of 0 photos analysed, 0 faces.")).toBeVisible();

      // The information text for the guests, with the event's name and the delay.
      await section.getByText("Information for your guests").click();
      const text = section.getByRole("textbox", { name: "Information for your guests" });
      await expect(text).toHaveValue(new RegExp(`At ${name}, the guests' photos`));
      await expect(text).toHaveValue(/deleted 3 days after the event at the latest/);
      if (SHOTS) await section.screenshot({ path: `${SHOTS}/admin-on-1440-light.png` });

      // Survives a reload: the setting is the event's.
      await page.reload();
      await expect(section.getByText("On.", { exact: true })).toBeVisible();
      await section.getByRole("button", { name: "Turn off" }).click();
      const confirm = page.getByRole("dialog", { name: "Turn off “Find my photos”?" });
      await confirm.getByRole("button", { name: "Turn off" }).click();
      await expect(section.getByText("Off. Guests don't see it, and no face is analysed.")).toBeVisible();
    });

    test("phone and dark theme", async ({ browser }) => {
      test.skip(!SHOTS, "captures only");
      for (const [width, theme] of [[390, "dark"], [1440, "dark"], [390, "light"]] as const) {
        const context = await browser.newContext({ viewport: { width, height: 900 } });
        await context.addCookies([{ name: "gr_theme", value: theme, url: server.url }]);
        const page = await context.newPage();
        await signInPageAt(page, server.url);
        const { event } = await (await page.request.post(`${server.url}/api/admin/events`, { data: { name: `Shots ${uniqueSuffix()}`, sharedAlbum: "after" }, headers: { Origin: server.url } })).json();
        await page.goto(`${server.url}/admin/events/${event.id}?tab=settings#faces`);
        const section = page.locator("section#faces");
        await section.getByRole("button", { name: "Turn on…" }).click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await section.screenshot({ path: `${SHOTS}/admin-warning-${width}-${theme}.png` });
        await section.getByRole("checkbox").check();
        await section.getByRole("button", { name: "Turn on", exact: true }).click();
        await expect(section.getByText("On.", { exact: true })).toBeVisible();
        await section.screenshot({ path: `${SHOTS}/admin-on-${width}-${theme}.png` });
        await context.close();
      }
    });
  });
});
