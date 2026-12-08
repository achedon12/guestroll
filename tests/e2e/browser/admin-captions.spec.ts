import { expect, test, type APIRequestContext } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent, photo } from "../helpers";

async function uploadWithCaption(guest: APIRequestContext, slug: string, caption: string): Promise<string> {
  await guest.post(`/api/e/${slug}/join`);
  const res = await guest.post(`/api/e/${slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() }, caption } });
  expect(res.status()).toBe(201);
  return (await res.json()).photo.id;
}

test.describe("guests' captions in the admin", () => {
  test("a rude caption is cleared from the review in one key, the photo stays", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const guest = await client(baseURL!);
    const id = await uploadWithCaption(guest, event.slug, "Rude words <script>alert(1)</script>");

    await signInPage(page, baseURL!);
    page.on("dialog", () => {
      throw new Error("a caption ran as code");
    });
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tile = page.locator("[data-tile]");
    await expect(tile).toHaveCount(1);
    await expect(tile).toHaveAccessibleName(/caption: Rude words <script>alert\(1\)<\/script>/);

    await tile.dblclick();
    const review = page.getByRole("dialog");
    await expect(review.getByText("Rude words <script>alert(1)</script>")).toBeVisible();
    await expect(review.getByRole("button", { name: "Remove the caption" })).toHaveAttribute("aria-keyshortcuts", "c");
    await page.keyboard.press("c");
    await expect(page.getByText("Caption removed")).toBeVisible();
    await expect(review.getByText("Removed: the guest can't write another on this photo.")).toBeVisible();
    await expect(review.getByText(/Rude words/)).toHaveCount(0);

    const own = (await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos[0];
    expect(own).toMatchObject({ id, status: "visible", captionEditable: false });
    expect(own.caption).toBeUndefined();

    // The hosts write their own instead; typing "c" or "h" in the field is typing.
    await review.getByRole("button", { name: "Write one" }).click();
    await review.getByLabel("Caption").fill("chocolate cake");
    await review.getByLabel("Caption").press("Enter");
    await expect(page.getByText("Caption saved")).toBeVisible();
    await expect(review.getByText("chocolate cake")).toBeVisible();
    expect((await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos[0]).toMatchObject({ status: "visible", caption: "chocolate cake" });
  });

  test("in pre-moderation, captions to approve get their own filter", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre", sharedAlbum: "during" });
    const guest = await client(baseURL!);
    const id = await uploadWithCaption(guest, event.slug, "First dance");

    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    // Approving the photo approves the caption the review showed with it.
    await page.locator("[data-tile]").dblclick();
    await expect(page.getByRole("dialog").getByText("First dance")).toBeVisible();
    await page.keyboard.press("a");
    await expect(page.getByText("1 photo approved")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await (await host.get(`/api/admin/events/${event.id}/photos?counts=1`)).json()).counts.captions).toBe(0);

    await guest.patch(`/api/e/${event.slug}/photos/${id}`, { data: { caption: "First dance 💃" } });
    await page.reload();
    await page.getByRole("tab", { name: "Captions to approve 1" }).click();
    const tile = page.locator("[data-tile]");
    await expect(tile).toHaveCount(1);
    await expect(tile).toHaveAccessibleName(/, visible, .*caption waiting for approval: First dance 💃$/);
    await tile.dblclick();
    await page.getByRole("dialog").getByRole("button", { name: "Approve the caption" }).click();
    await expect(page.getByText("Caption approved")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tile).toHaveCount(0);
    await expect(page.getByText("No caption waiting for you.")).toBeVisible();

    await page.goto(`/admin/events/${event.id}?tab=settings`);
    await expect(page.getByRole("switch", { name: /Guests can add a caption/ })).toBeChecked();
  });

  test("the live wall shows approved captions once the hosts ask for them", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const guest = await client(baseURL!);
    await uploadWithCaption(guest, event.slug, "Uncle Tom's speech");

    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}/wall`);
    await expect(page.locator("main img").first()).toBeVisible();
    await expect(page.getByText("Uncle Tom's speech")).toHaveCount(0);

    await host.patch(`/api/admin/events/${event.id}`, { data: { wallStyle: { showCaptions: true } } });
    await page.reload();
    const words = page.getByText("“Uncle Tom's speech”");
    await expect(words).toBeVisible();
    // Big enough to read from the back of the room.
    expect(Number.parseFloat(await words.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(20);

    // Captions off for the event: none on the wall either.
    await host.patch(`/api/admin/events/${event.id}`, { data: { guestCaptions: false } });
    await page.reload();
    await expect(page.locator("main img").first()).toBeVisible();
    await expect(page.getByText(/Uncle Tom's speech/)).toHaveCount(0);
  });
});
