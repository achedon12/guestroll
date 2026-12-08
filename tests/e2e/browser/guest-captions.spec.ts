import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { admin, createEvent, photo } from "../helpers";

// The narrowest phone the album is drawn for.
test.use({ viewport: { width: 390, height: 844 } });

async function albumOf(host: APIRequestContext, eventId: string) {
  return (await (await host.get(`/api/admin/events/${eventId}/photos`)).json()).photos as { id: string; caption?: string }[];
}

async function shoot(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Take a photo" }).click();
  await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
}

async function guest(browser: Browser, slug: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`/e/${slug}`);
  await page.getByRole("button", { name: "Stay anonymous" }).click();
  return page;
}

test.describe("a guest's caption", () => {
  test("is written on the print just taken, shows under it and in the album's viewer, next to the heart", async ({ page, browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during", captureMode: "camera" });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();
    await shoot(page);

    await expect(page.getByText("Tap a print to add a caption.")).toBeVisible();
    const print = page.getByRole("button", { name: "Add a caption to this photo" });
    const box = await print.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await print.click();

    const dialog = page.getByRole("dialog", { name: "Add a caption" });
    const field = dialog.getByLabel("Caption");
    await expect(field).toBeFocused();
    await expect(dialog.getByText("140 characters left")).toBeVisible();
    await field.fill("Uncle Tom's   speech 🥂");
    // Counted as the server counts: spaces collapsed, the emoji one character.
    await expect(dialog.getByText("120 characters left")).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText("120 characters left");
    await field.fill("x".repeat(142));
    await expect(dialog.getByText("2 characters too many")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await field.fill("Uncle Tom's   speech 🥂");
    await field.press("Enter");
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("button", { name: "Edit the caption: Uncle Tom's speech 🥂" })).toBeVisible();
    // Under the print in "Your photos".
    await expect(page.getByRole("listitem").filter({ hasText: "Uncle Tom's speech 🥂" })).toBeVisible();
    await expect.poll(async () => (await albumOf(host, event.id))[0]?.caption).toBe("Uncle Tom's speech 🥂");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Another guest reads it under the photo, and the heart still works beside it.
    const bob = await guest(browser, event.slug);
    await bob.getByRole("tab", { name: "The whole album" }).click();
    await bob.locator("ul li button").first().tap();
    const viewer = bob.getByRole("dialog");
    await expect(viewer.getByText("Uncle Tom's speech 🥂")).toBeVisible();
    // The whole screen: the caption dialog beside it in the page takes no room from it.
    expect((await viewer.boundingBox())!.height).toBe(844);
    await expect(viewer.getByRole("button", { name: /caption/i })).toHaveCount(0);
    const heart = viewer.getByRole("button", { name: /^Love this photo/ });
    await heart.tap();
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    const [caption, button] = [await viewer.getByText("Uncle Tom's speech 🥂").boundingBox(), await heart.boundingBox()];
    expect(caption!.y + caption!.height).toBeLessThanOrEqual(button!.y);
    expect(await bob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Its author changes it, then removes it, from the viewer of "Your photos".
    await page.getByRole("button", { name: "Anonymous" }).click();
    const mine = page.getByRole("dialog").first();
    await mine.getByRole("button", { name: "Edit the caption" }).click();
    const editor = page.getByRole("dialog", { name: "Edit the caption" });
    await expect(editor.getByLabel("Caption")).toHaveValue("Uncle Tom's speech 🥂");
    await editor.getByLabel("Caption").fill("The cake");
    await editor.getByRole("button", { name: "Save" }).click();
    await expect(editor).toBeHidden();
    await expect(page.locator("p").filter({ hasText: "The cake" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Edit the caption", exact: true }).click();
    await page.getByRole("dialog", { name: "Edit the caption" }).getByRole("button", { name: "Remove the caption" }).click();
    await expect(page.getByRole("button", { name: "Add a caption", exact: true })).toBeVisible();
    await expect.poll(async () => (await albumOf(host, event.id))[0]?.caption).toBeUndefined();
    // The print in the tray follows what the viewer did.
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("button", { name: "Add a caption to this photo" })).toBeVisible();
  });

  test("written while the phone is offline, is sent with the photo on the next visit", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { captureMode: "camera" });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();

    let offline = true;
    const sent: { method: string; body: string }[] = [];
    await page.route(`**/api/e/${event.slug}/photos**`, (route) => {
      const method = route.request().method();
      if (method === "GET") return route.continue();
      if (offline) return route.abort("internetdisconnected");
      sent.push({ method, body: route.request().postDataBuffer()?.toString("utf8") ?? "" });
      return route.continue();
    });
    await shoot(page);
    await expect(page.getByText(/Uploading 1/)).toBeVisible();
    // While it waits for the network.
    await page.getByRole("button", { name: "Add a caption to this photo" }).click();
    await page.getByRole("dialog", { name: "Add a caption" }).getByLabel("Caption").fill("Sent later");
    await page.getByRole("dialog", { name: "Add a caption" }).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Edit the caption: Sent later" })).toBeVisible();

    await page.reload();
    offline = false;
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Sent later" }).first()).toBeVisible();
    const album = await albumOf(host, event.id);
    expect(album).toHaveLength(1);
    expect(album[0].caption).toBe("Sent later");
    // In the upload itself, from the saved queue: no second request needed.
    expect(sent.map((r) => r.method)).toEqual(["POST"]);
    expect(sent[0].body).toContain('name="caption"');
    expect(sent[0].body).toContain("Sent later");
  });
});
