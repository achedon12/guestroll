import { expect, test } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload } from "../helpers";
import { blurredScene, scene, sceneCopy } from "../scenes";

test.describe("to review", () => {
  test.describe.configure({ timeout: 120_000 });

  test("filters the flagged photos by reason, keeps the best of a burst and keeps a photo set aside", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { autoModeration: { blurry: "hold" } });
    const guest = await client(baseURL!);
    await joinAndUpload(guest, event.slug, 1, () => scene(0));
    await joinAndUpload(guest, event.slug, 1, () => sceneCopy(0));
    await joinAndUpload(guest, event.slug, 1, () => blurredScene(5));
    await joinAndUpload(guest, event.slug, 1, () => scene(3));

    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    // The blurry photo was set aside: the sheet opens on the pending ones.
    await expect(page.getByRole("tab", { name: "Pending 1" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: "To review 3" }).click();
    const tiles = page.locator("[data-tile]");
    await expect(tiles).toHaveCount(3);
    await expect(page.getByText(/guests never see it/)).toBeVisible();
    // Each tile says why, and how sure.
    await expect(tiles.first()).toHaveAttribute("aria-label", /% sure/);
    await expect(page.locator('[data-tile][aria-label*="probably blurry"]')).toHaveCount(1);
    await expect(page.locator('[data-tile][aria-label*="best of its group"]')).toHaveCount(1);

    // By reason: the pair of duplicates.
    await page.getByRole("tab", { name: "Duplicates 2" }).click();
    await expect(tiles).toHaveCount(2);
    await tiles.first().click();
    await expect(page.getByText("1 selected")).toBeVisible();
    await page.getByRole("button", { name: "Keep the best" }).click();
    await expect(page.getByText("Best photos kept, 1 other hidden")).toBeVisible();
    await expect(page.getByText("Nothing to review: no photo flagged.")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Hidden 1" })).toBeVisible();

    // The blurry one, set aside: Keep shows it, from the review full size.
    await page.getByRole("tab", { name: "All reasons" }).click();
    await expect(tiles).toHaveCount(1);
    await tiles.first().dblclick();
    const review = page.getByRole("dialog");
    await expect(review.getByText(/probably blurry, \d+% sure/)).toBeVisible();
    await expect(review.getByText("Set aside until you approve it")).toBeVisible();
    await review.getByRole("button", { name: "Keep", exact: true }).click();
    await expect(page.getByText("1 photo kept")).toBeVisible();
    await expect(page.getByRole("tab", { name: "To review 0" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Pending 0" })).toBeVisible();
  });

  test("the event's automatic checks are set from its settings", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=settings`);
    const nudity = page.getByLabel("Nudity", { exact: true });
    await expect(nudity).toHaveValue("off");
    await expect(page.getByLabel("Blurry photos")).toHaveValue("flag");
    await nudity.selectOption("hold");
    await page.getByLabel("Duplicates and bursts").selectOption("off");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect.poll(async () => (await (await host.get(`/api/admin/events/${event.id}`)).json()).event.autoModeration).toMatchObject({ nudity: "hold", duplicate: "off", blurry: "flag" });
  });
});
