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
});
