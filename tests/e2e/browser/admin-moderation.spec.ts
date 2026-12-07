import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

test.describe("contact sheet", () => {
  test.describe.configure({ timeout: 120_000 });

  test("selects across loaded pages and reports what the server changed", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 105);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("ul[role=list] li");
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

  test("a failed load shows an error with a retry, never the empty state", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 101);
    await signInPage(page, baseURL!);

    // The next page fails, then works again.
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    await expect(page.locator("ul[role=list] li")).toHaveCount(100);
    await page.route(/\/photos\?.*before=/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"generic"}' }));
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The next photos couldn't be loaded." })).toBeVisible();
    await page.unroute(/\/photos\?.*before=/);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("ul[role=list] li")).toHaveCount(101);

    // The first page fails: an error, not "No photos here."
    await page.route(/\/api\/admin\/events\/[^/]+\/photos\?/, (route) => route.abort());
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "The photos couldn't be loaded." })).toBeVisible();
    await expect(page.getByText("No photos here.")).toHaveCount(0);
  });
});
