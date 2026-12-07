import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

// Runs in the "mobile" project: a phone with touch and mobile layout, where a page
// that grows wider than the screen is zoomed out instead of clipped.
test.describe("admin on a phone", () => {
  test("the selection bar fits the screen, and the page doesn't grow sideways", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 4);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("[data-tile]");
    await tiles.nth(0).tap();
    await tiles.nth(1).tap();
    await expect(page.getByText("2 selected")).toBeVisible();

    const viewport = page.viewportSize()!;
    // The last control of the bar (clear the selection) is fully on screen.
    const clear = page.getByRole("button", { name: "Cancel" });
    await expect(clear).toBeInViewport({ ratio: 1 });
    const box = (await clear.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    // The secondary actions sit under "More", not in the bar.
    await expect(page.getByRole("button", { name: "Favorite", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Approve" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Delete" })).toBeInViewport({ ratio: 1 });
    // The review button is a full touch target on a phone.
    const review = (await page.getByRole("button", { name: /^Review full size: / }).first().boundingBox())!;
    expect(Math.min(review.width, review.height)).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test.describe("at 390 px", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the support footer and card fit, with full touch targets", async ({ page, baseURL }) => {
      const host = await admin(baseURL!);
      const event = await createEvent(host);
      await importPhotos(host, event.id, 20);
      expect((await host.post(`/api/admin/events/${event.id}/end`)).ok()).toBe(true);
      await signInPage(page, baseURL!, { locale: "fr" });

      await page.goto(`/admin/events/${event.id}?tab=share`);
      const card = page.locator("[data-support-card]");
      await expect(card).toHaveCount(1);
      const footer = page.getByRole("contentinfo");
      const targets = [...(await card.locator("a, button").all()), ...(await footer.locator("a").all())];
      expect(targets.length).toBe(8);
      for (const target of targets) {
        const box = (await target.boundingBox())!;
        expect(box.height, await target.innerText()).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      await card.getByRole("button", { name: "Plus tard" }).click();
      await expect(card).toHaveCount(0);
      for (const url of ["/admin", "/admin/settings/account"]) {
        await page.goto(url);
        await expect(footer.locator("a[data-support]")).toHaveCount(3);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      }
    });
  });
});
