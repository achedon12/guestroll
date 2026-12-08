import { devices, expect, test, type Page } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, createEvent, photo } from "../helpers";

/** No element of the page sticks out sideways: nothing to scroll horizontally on a phone. */
async function expectNoSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test.describe("QR codes per table", () => {
  test("the hosts set up three places, print one card, and a guest's photo from table 2 is filed under it", async ({ page, browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: "Julie & Thomas", captureMode: "camera" });
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const card = page.getByRole("group", { name: "QR codes per table" });

    // Numbered tables at once, then one named place.
    await card.getByLabel("Numbered tables").fill("2");
    await card.getByRole("button", { name: "Add tables 1 to 2" }).click();
    await expect(page.getByText("2 places added")).toBeVisible();
    await card.getByLabel("Name of the place").fill("Terrace");
    await card.getByRole("button", { name: "Add", exact: true }).click();
    const places = card.getByRole("list", { name: "Places, in order" }).getByRole("listitem");
    await expect(places).toHaveCount(3);
    await expect(places.nth(2)).toContainText("Terrace");

    // Reordered with the keyboard: the terrace goes first, and it's said.
    await card.getByRole("button", { name: "Move Terrace up" }).focus();
    await page.keyboard.press("Enter");
    await expect(places.nth(1)).toContainText("Terrace");
    // The focus follows the place: its "up" arrow again, then "down" once at the top.
    await expect(card.getByRole("button", { name: "Move Terrace up" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(places.nth(0)).toContainText("Terrace");
    await expect(card.getByRole("button", { name: "Move Terrace down" })).toBeFocused();
    await expect(card.getByRole("status").first()).toHaveText("Terrace: position 1 of 3");

    // Table 2's card opens in a tab, ready to print, with its own code.
    const [poster] = await Promise.all([page.context().waitForEvent("page"), card.getByRole("link", { name: "Print card: Table 2" }).click()]);
    await poster.waitForLoadState();
    await expect(poster.getByRole("heading", { name: "Julie & Thomas" })).toBeVisible();
    await expect(poster.getByText("Table 2", { exact: true })).toBeVisible();
    const qr = poster.getByRole("img", { name: /^Table 2: / });
    await expect(qr).toBeVisible();
    expect(await qr.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    const link = (await poster.locator("article p").last().textContent())!;
    expect(link).toMatch(new RegExp(`/e/${event.slug}\\?at=[a-z0-9]{10}$`));
    await poster.close();

    // And its PNG downloads.
    await card.getByRole("button", { name: "QR code of Table 2" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "PNG image" }).click()]);
    expect(download.suggestedFilename()).toBe("qr-julie-thomas-table-2.png");

    // A guest scans table 2 on a phone and sends a photo.
    const phone = await browser.newContext({ ...devices["Pixel 7"], viewport: { width: 390, height: 844 } });
    const guest = await phone.newPage();
    await guest.goto(`/e/${event.slug}?at=${link.split("?at=")[1]}`);
    await guest.getByRole("button", { name: "Stay anonymous" }).click();
    await expect(guest.getByText("Photos sent from here are tagged Table 2.")).toBeVisible();
    const chooser = guest.waitForEvent("filechooser");
    await guest.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(guest.getByText("01", { exact: true })).toBeVisible();
    // Back on the plain link later: the phone still knows its table.
    await guest.goto(`/e/${event.slug}`);
    await expect(guest.getByText("Photos sent from here are tagged Table 2.")).toBeVisible();
    await expectNoSideScroll(guest);
    await phone.close();

    // The hosts filter on table 2: the photo is there, with its place in the review.
    await page.goto(`/admin/events/${event.id}`);
    const filter = page.getByLabel("Place");
    await expect(filter.locator("option")).toHaveText(["All places", "Terrace (0)", "Table 1 (0)", "Table 2 (1)", "No place (0)"]);
    const tiles = page.getByRole("list", { name: "Photos" }).locator("[data-tile]");
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toHaveAccessibleName(/Table 2/);
    await filter.selectOption({ label: "Table 1 (0)" });
    await expect(page.getByText("No photos here.")).toBeVisible();
    await filter.selectOption({ label: "Table 2 (1)" });
    await expect(tiles).toHaveCount(1);
    await filter.selectOption({ label: "All places" });
    await tiles.first().dblclick();
    const review = page.getByRole("dialog");
    await expect(review.getByText("Table 2")).toBeVisible();
    await page.keyboard.press("Escape");

    // The stats count it under its place.
    await page.goto(`/admin/events/${event.id}?tab=stats`);
    await expect(page.getByText("Photos per place")).toBeVisible();
  });

  test("the places card fits a 390 px phone, with touch-sized buttons", async ({ browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await host.post(`/api/admin/events/${event.id}/spots`, { data: { labels: ["Table 1", "The very long name of the garden terrace"] } });
    const phone = await browser.newContext({ ...devices["Pixel 7"], viewport: { width: 390, height: 844 } });
    const page = await phone.newPage();
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const list = page.getByRole("list", { name: "Places, in order" });
    await list.scrollIntoViewIfNeeded();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expectNoSideScroll(page);
    for (const control of [...(await list.getByRole("button").all()), ...(await list.getByRole("link").all())]) {
      const box = (await control.boundingBox())!;
      const name = (await control.getAttribute("aria-label")) ?? "";
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
    }

    // The keyboard keeps its place: back on "Rename" after a rename, on the next row after a delete.
    // Escape cancels a rename.
    await list.getByRole("button", { name: "Rename Table 1" }).click();
    await list.getByRole("textbox", { name: "Name of the place" }).fill("Nope");
    await page.keyboard.press("Escape");
    await expect(list.getByRole("textbox")).toHaveCount(0);
    await expect(list.getByRole("button", { name: "Rename Table 1" })).toBeFocused();
    await list.getByRole("button", { name: "Rename Table 1" }).click();
    await list.getByRole("textbox", { name: "Name of the place" }).fill("Table 9");
    await list.getByRole("button", { name: "Save" }).click();
    await expect(list.getByRole("button", { name: "Rename Table 9" })).toBeFocused();
    await list.getByRole("button", { name: "Delete Table 9" }).click();
    await page.getByRole("button", { name: "Delete the place" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list.getByRole("button", { name: "Delete The very long name of the garden terrace" })).toBeFocused();
    await phone.close();
  });
});
