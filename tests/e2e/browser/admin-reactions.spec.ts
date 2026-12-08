import { expect, test } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

test.describe("guests' hearts in the admin", () => {
  test("counts on the sheet, the most loved first, in the review and the stats", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const alice = await client(baseURL!);
    const [, loved, liked] = await joinAndUpload(alice, event.slug, 3);
    for (let i = 0; i < 3; i++) {
      const fan = await client(baseURL!);
      await fan.post(`/api/e/${event.slug}/join`);
      await fan.put(`/api/e/${event.slug}/photos/${loved}/reaction`);
      if (i === 0) await fan.put(`/api/e/${event.slug}/photos/${liked}/reaction`);
    }

    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("[data-tile]");
    await expect(tiles).toHaveCount(3);
    // Each tile's name says its hearts; a photo without any says nothing of them.
    await expect(page.locator('[data-tile][aria-label*="3 hearts"]')).toHaveCount(1);
    await expect(page.locator('[data-tile][aria-label*="1 heart"]')).toHaveCount(1);
    await expect(page.locator('[data-tile][aria-label*="heart"]')).toHaveCount(2);

    await page.getByRole("tab", { name: "Most loved 2" }).click();
    await expect(tiles).toHaveCount(2);
    await expect(tiles.first()).toHaveAccessibleName(/3 hearts/);
    await expect(tiles.nth(1)).toHaveAccessibleName(/1 heart\b/);

    await tiles.first().dblclick();
    const review = page.getByRole("dialog");
    await expect(review.getByText("3 hearts")).toBeVisible();
    // Hidden, its hearts stop counting: it leaves "most loved".
    await page.keyboard.press("h");
    await expect(page.getByText("1 photo hidden")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tiles).toHaveCount(1);
    await expect(page.getByRole("tab", { name: "Most loved 1" })).toBeVisible();

    await page.goto(`/admin/events/${event.id}?tab=stats`);
    await expect(page.getByRole("heading", { name: "Most loved" })).toBeVisible();
    await expect(page.getByText("heart from guests")).toBeVisible();

    await page.goto(`/admin/events/${event.id}?tab=settings`);
    await expect(page.getByRole("switch", { name: /Guests can react with a heart/ })).toBeChecked();
  });
});
