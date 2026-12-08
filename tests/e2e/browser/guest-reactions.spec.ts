import { expect, test, type Browser, type Page } from "@playwright/test";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

// The narrowest phone the album is drawn for.
test.use({ viewport: { width: 390, height: 844 } });

/** A guest of their own (a fresh browser), on the shared album. */
async function guestOnAlbum(browser: Browser, slug: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`/e/${slug}`);
  await page.getByRole("button", { name: "Stay anonymous" }).click();
  await page.getByRole("tab", { name: "The whole album" }).click();
  return page;
}

const heart = (page: Page) => page.getByRole("button", { name: /^Love this photo/ });

test.describe("hearts on the shared album", () => {
  test("two guests heart a photo: the count reaches 2, each sees their own heart", async ({ browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    await joinAndUpload(await client(baseURL!), event.slug, 1);

    const bob = await guestOnAlbum(browser, event.slug);
    await expect(bob.getByText("Tap ♥, or double-tap a photo in full screen, to love it.", { exact: false })).toBeVisible();
    await expect(heart(bob)).toHaveAttribute("aria-pressed", "false");
    await expect(heart(bob)).toHaveAccessibleName("Love this photo, 0 hearts");
    // A real touch target on a phone.
    const box = await heart(bob).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await heart(bob).tap();
    await expect(heart(bob)).toHaveAttribute("aria-pressed", "true");
    await expect(heart(bob)).toHaveAccessibleName("Love this photo, 1 heart");
    await expect(bob.getByRole("status").filter({ hasText: "Heart added" })).toBeAttached();

    const carol = await guestOnAlbum(browser, event.slug);
    await expect(heart(carol)).toHaveAccessibleName("Love this photo, 1 heart");
    await expect(heart(carol)).toHaveAttribute("aria-pressed", "false");
    await heart(carol).tap();
    await expect(heart(carol)).toHaveAccessibleName("Love this photo, 2 hearts");

    // After a reload each guest finds the count and their own heart; the album doesn't scroll sideways.
    await bob.reload();
    await bob.getByRole("tab", { name: "The whole album" }).click();
    await expect(heart(bob)).toHaveAccessibleName("Love this photo, 2 hearts");
    await expect(heart(bob)).toHaveAttribute("aria-pressed", "true");
    expect(await bob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Taken back from the viewer, then a double tap on the photo puts it again.
    await bob.locator("ul li button").first().tap();
    const viewer = bob.getByRole("dialog");
    await expect(viewer.getByRole("button", { name: /^Love this photo/ })).toHaveAttribute("aria-pressed", "true");
    await viewer.getByRole("button", { name: /^Love this photo/ }).tap();
    await expect(viewer.getByRole("button", { name: /^Love this photo/ })).toHaveAttribute("aria-pressed", "false");
    await expect(viewer.getByRole("button", { name: /^Love this photo/ })).toHaveAccessibleName("Love this photo, 1 heart");
    const photo = viewer.locator("img").first();
    await photo.tap();
    await photo.tap();
    await expect(viewer.getByRole("button", { name: /^Love this photo/ })).toHaveAttribute("aria-pressed", "true");
    await expect(viewer.getByRole("button", { name: /^Love this photo/ })).toHaveAccessibleName("Love this photo, 2 hearts");
    // A double tap never takes it back.
    await photo.tap();
    await photo.tap();
    await expect(viewer.getByRole("button", { name: /^Love this photo/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("no heart once the hosts turn hearts off", async ({ browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during", guestReactions: false });
    await joinAndUpload(await client(baseURL!), event.slug, 1);
    const bob = await guestOnAlbum(browser, event.slug);
    await expect(bob.locator("ul li")).toHaveCount(1);
    await expect(heart(bob)).toHaveCount(0);
    await expect(bob.getByText("Tap ♥", { exact: false })).toHaveCount(0);
  });

  test("a gallery link's visitor gets no heart", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    await joinAndUpload(await client(baseURL!), event.slug, 1);
    const { share } = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: { password: "family-password" } })).json();
    await page.goto(`/g/${share.token}`);
    await page.getByLabel("Password", { exact: true }).fill("family-password");
    await page.getByRole("button", { name: /open|unlock|view/i }).click();
    await expect(page.locator("ul li")).toHaveCount(1);
    await expect(heart(page)).toHaveCount(0);
  });
});
