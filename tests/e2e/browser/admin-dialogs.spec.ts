import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

test.describe("confirmations and notices", () => {
  test("deleting photos asks first: cancel keeps them, confirm deletes and says how many", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 3);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("ul[role=list] li");
    await expect(tiles).toHaveCount(3);

    await page.getByRole("button", { name: "Select all", exact: true }).click();
    const opener = page.getByRole("button", { name: "Delete", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Delete 3 photos permanently?" });
    await expect(dialog).toBeVisible();
    // Focus starts inside the dialog, and Escape gives it back to the opener.
    await expect(dialog.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(tiles).toHaveCount(3);

    await opener.click();
    await dialog.getByRole("button", { name: "Delete 3 photos" }).click();
    await expect(page.getByRole("status").filter({ hasText: "3 photos deleted" })).toBeVisible();
    await expect(page.getByText("No photos here.")).toBeVisible();
  });

  test("a hidden photo can be brought back with Undo", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 2);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    await page.getByRole("tab", { name: "Visible" }).click();
    await expect(page.locator("ul[role=list] li")).toHaveCount(2);
    await page.getByRole("button", { name: "Select all", exact: true }).click();
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    await expect(page.getByText("No photos here.")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator("ul[role=list] li")).toHaveCount(2);
  });

  test("rotating the guest link works with the keyboard alone", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const rotate = page.getByRole("button", { name: "Generate a new link" });
    await rotate.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Generate a new link?" });
    await expect(dialog).toBeVisible();
    // Cancel keeps the link.
    await page.keyboard.press("Escape");
    await expect(rotate).toBeFocused();
    await expect(page.getByText(`/e/${event.slug}`).first()).toBeVisible();

    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "Generate a new link" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("New link ready")).toBeVisible();
    await expect(page.getByText(`/e/${event.slug}`)).toHaveCount(0);
    expect((await page.request.get(`/e/${event.slug}`)).status()).toBe(404);
  });

  test("filters move with the arrow keys", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const all = page.getByRole("tab", { name: "All", exact: true });
    await expect(all).toHaveAttribute("aria-selected", "true");
    await all.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Pending" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Pending" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Duplicates" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(all).toHaveAttribute("aria-selected", "true");
    // One tab stop for the whole strip.
    await expect(page.getByRole("tab", { name: "Visible" })).toHaveAttribute("tabindex", "-1");
  });
});
