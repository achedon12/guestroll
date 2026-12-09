import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

test.describe("contact sheet", () => {
  test.describe.configure({ timeout: 120_000 });

  test("selects across loaded pages and reports what the server changed", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 105);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("[data-tile]");
    await expect(tiles).toHaveCount(100);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(tiles).toHaveCount(105);
    await page.getByRole("button", { name: "Select all", exact: true }).click();
    await expect(page.getByText("105 selected")).toBeVisible();
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(page.getByText("105 photos hidden")).toBeVisible();
    // Loaded pages stay: the list was updated in place, not reloaded.
    await expect(tiles).toHaveCount(105);
  });

  test("shift-click selects a range", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 8, 1);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("[data-tile]");
    await expect(tiles).toHaveCount(8);
    await tiles.nth(1).click();
    await tiles.nth(5).click({ modifiers: ["Shift"] });
    await expect(page.getByText("5 selected")).toBeVisible();
    await expect(tiles.nth(3)).toHaveAttribute("aria-pressed", "true");
    await expect(tiles.nth(6)).toHaveAttribute("aria-pressed", "false");
  });

  test("reviews pending photos with the keyboard alone, and the counts follow", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre" });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    await guest.post(`/api/e/${event.slug}/guest`, { data: { name: "Camille" } });
    await joinAndUpload(guest, event.slug, 4);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}`);
    await expect(page.getByRole("tab", { name: "Pending 4" })).toHaveAttribute("aria-selected", "true");
    // The tile says who, and its state.
    await expect(page.getByRole("button", { name: /^Camille, .*pending/ }).first()).toBeVisible();

    // The sheet is one tab stop; from there on, keys only.
    await page.locator("[data-tile]").first().focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    const review = page.getByRole("dialog", { name: /Camille, 1 of 4/ });
    await expect(review).toBeVisible();
    // Each approval leaves the pending filter, and the review moves on to the next one.
    for (const left of [3, 2, 1]) {
      await page.keyboard.press("a");
      await expect(page.getByRole("dialog", { name: new RegExp(`Camille, 1 of ${left}`) })).toBeVisible();
    }
    await page.keyboard.press("h");
    await expect(page.getByRole("tab", { name: "Visible 3" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Hidden 1" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Pending 0" })).toBeVisible();
    await expect(review).toBeHidden();
    // Agrees with the server.
    const counts = (await (await host.get(`/api/admin/events/${event.id}/photos?counts=1`)).json()).counts;
    expect(counts).toMatchObject({ pending: 0, visible: 3, hidden: 1 });
  });

  test("in the review view, results show inside it, Undo works, and closing keeps focus on the sheet", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 3);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    // A visible button opens a photo (a double tap would toggle the selection twice).
    await page.getByRole("button", { name: /^Review full size: / }).first().click();
    const review = page.getByRole("dialog", { name: /1 of 3/ });
    await expect(review).toBeVisible();
    await review.getByRole("button", { name: "Favorite", exact: true }).click();
    // The page behind is inert: the notice lives in the dialog, readable and clickable.
    // The review moved on to the next photo: its title changed.
    const notice = page.getByRole("dialog").getByRole("status").filter({ hasText: "1 photo added to favorites" });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await (await host.get(`/api/admin/events/${event.id}/photos?counts=1`)).json()).counts.favorites).toBe(0);

    // A/H/F without a selection change nothing; with one, they act on it.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    // Back on the sheet, on the photo last reviewed (the second one).
    await expect(page.locator("[data-tile]").nth(1)).toBeFocused();
    await page.keyboard.press("h");
    await expect(page.getByRole("tab", { name: "Hidden 0" })).toBeVisible();
    await page.keyboard.press("Space");
    await page.keyboard.press("h");
    await expect(page.getByRole("tab", { name: "Hidden 1" })).toBeVisible();
  });

  test("selects every photo of a filter beyond the loaded page", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 103);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    await expect(page.locator("[data-tile]")).toHaveCount(100);
    await page.getByRole("button", { name: "Select all 103" }).click();
    await expect(page.getByText("103 selected")).toBeVisible();
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(page.getByText("103 photos hidden")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Hidden 103" })).toBeVisible();
  });

  test("on a phone, every filter is reachable and the selection bar fits on one line", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 4);
    await page.setViewportSize({ width: 390, height: 844 });
    await signInPage(page, baseURL!, { locale: "de" });
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const duplicates = page.getByRole("tab", { name: /^Zu prüfen/ });
    await duplicates.click();
    await expect(duplicates).toHaveAttribute("aria-selected", "true");
    await expect(duplicates).toBeInViewport();
    await page.getByRole("tab", { name: /^Alle \d/ }).click();
    await page.locator("[data-tile]").first().click();
    const bar = page.getByText("1 ausgewählt").locator("..");
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // One line: no taller than one row of 44 px targets plus padding.
    expect(box.height).toBeLessThan(60);
  });

  test("a failed load shows an error with a retry, never the empty state", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 101);
    await signInPage(page, baseURL!);

    // The next page fails, then works again.
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    await expect(page.locator("[data-tile]")).toHaveCount(100);
    await page.route(/\/photos\?.*before=/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"generic"}' }));
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The next photos couldn't be loaded." })).toBeVisible();
    await page.unroute(/\/photos\?.*before=/);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("[data-tile]")).toHaveCount(101);

    // The first page fails: an error, not "No photos here."
    await page.route(/\/api\/admin\/events\/[^/]+\/photos\?/, (route) => route.abort());
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "The photos couldn't be loaded." })).toBeVisible();
    await expect(page.getByText("No photos here.")).toHaveCount(0);
  });
});
