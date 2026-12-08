import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

test.describe("dashboard", () => {
  test("lists what needs attention first, linking to the photos waiting", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre" });
    const guest = await client(baseURL!);
    // More than other tests leave pending, so it ranks in the five shown.
    await joinAndUpload(guest, event.slug, 7);

    await page.setViewportSize({ width: 390, height: 844 });
    await signInPage(page, baseURL!);
    await page.goto("/admin");
    const attention = page.getByRole("region", { name: "Needs attention" });
    const link = attention.getByRole("listitem").filter({ hasText: event.name }).getByRole("link", { name: "7 to approve" });
    // On a phone, the first thing to do is on screen without scrolling.
    await expect(link).toBeInViewport();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/admin/events/${event.id}\\?tab=photos`));
    await expect(page.getByRole("tab", { name: "Pending 7" })).toHaveAttribute("aria-selected", "true");
  });
  test("a switch is named by its label, its hint read as a description", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=settings`);
    const videos = page.getByRole("switch", { name: "Accept videos", exact: true });
    await expect(videos).toBeVisible();
    await expect(videos).toHaveAccessibleDescription(/.+/);
    // Its hint toggles it like the label, once per click.
    const filters = page.getByRole("switch", { name: "Let guests pick a filter", exact: true });
    const before = await filters.getAttribute("aria-checked");
    await page.locator(`#${await filters.getAttribute("aria-describedby")}`).click();
    await expect(filters).not.toHaveAttribute("aria-checked", before!);
  });

  test("names every control of the top bar on a phone, where only icons show", async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInPage(page, baseURL!);
    await page.goto("/admin/events");
    const bar = page.getByRole("banner");
    for (const name of ["Dashboard", "Events", "Settings"]) await expect(bar.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(bar.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(bar.getByRole("button", { name: "Sign out" })).toBeVisible();
  });
  test("keeps every link of the top bar, the current one included, in view at tablet and laptop widths in German and French", async ({ page, baseURL }) => {
    for (const locale of ["de", "fr"]) {
      await signInPage(page, baseURL!, { locale });
      for (const width of [768, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        for (const path of ["/admin", "/admin/settings/account"]) {
          await page.goto(path);
          const nav = page.locator("header nav");
          const { scrollWidth, clientWidth } = await nav.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
          expect(scrollWidth, `${locale} ${width} ${path}`).toBeLessThanOrEqual(clientWidth);
          await expect(nav.locator("[aria-current=page]")).toBeInViewport({ ratio: 1 });
          for (const link of await nav.getByRole("link").all()) await expect(link).toBeInViewport({ ratio: 1 });
        }
      }
    }
  });

  test("fills a wide screen: the bar and the page are no longer capped at 72rem", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 1);
    await signInPage(page, baseURL!);
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const path of ["/admin", "/admin/events", `/admin/events/${event.id}?tab=photos`]) {
      await page.goto(path);
      const main = (await page.locator("main").boundingBox())!;
      const bar = (await page.locator("header > div").boundingBox())!;
      // 72rem, the old cap: 1152 px.
      expect(main.width, path).toBeGreaterThan(1152);
      expect(bar.width, path).toBeGreaterThan(1152);
      // Edge to edge, the gutters inside.
      expect(main.x, path).toBe(0);
      expect(main.width, path).toBe(1920);
    }
    // The photo grid uses the room: more columns than the eight of a laptop.
    const columns = await page.locator("ul[aria-label=Photos]").evaluate((ul) => getComputedStyle(ul).gridTemplateColumns.split(" ").length);
    expect(columns).toBe(12);
  });
});
