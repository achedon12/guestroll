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
  test("a rude caption is hidden from the review in one key (and back with Undo), removed for good after a question, the photo stays", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const guest = await client(baseURL!);
    const id = await uploadWithCaption(guest, event.slug, "Rude words <script>alert(1)</script>");

    await signInPage(page, baseURL!);
    // A native alert() would mean the caption ran as code.
    let alerted = false;
    page.on("dialog", (dialog) => {
      alerted = true;
      void dialog.dismiss();
    });
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tile = page.locator("[data-tile]");
    await expect(tile).toHaveCount(1);
    await expect(tile).toHaveAccessibleName(/caption: Rude words <script>alert\(1\)<\/script>/);

    await tile.dblclick();
    const review = page.getByRole("dialog");
    await expect(review.getByText("Rude words <script>alert(1)</script>")).toBeVisible();
    const reviewDialog = page.getByRole("dialog").first();
    await expect(reviewDialog.getByRole("button", { name: "Hide the caption" })).toHaveAttribute("aria-keyshortcuts", "c");
    const own = async () => (await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos[0];

    // C hides it at once: out of everyone's sight, the guest locked out, one Undo away.
    await page.keyboard.press("c");
    await expect(page.getByText("Caption hidden")).toBeVisible();
    expect(await own()).toMatchObject({ id, status: "visible", captionEditable: false });
    expect((await own()).caption).toBeUndefined();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Caption restored")).toBeVisible();
    expect(await own()).toMatchObject({ caption: "Rude words <script>alert(1)</script>", captionEditable: true });

    // Removing is for good: asked first, and a "no" changes nothing.
    await reviewDialog.getByRole("button", { name: "Remove the caption" }).click();
    const question = page.getByRole("dialog", { name: "Remove this caption?" });
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect((await own()).caption).toBe("Rude words <script>alert(1)</script>");
    await reviewDialog.getByRole("button", { name: "Remove the caption" }).click();
    await question.getByRole("button", { name: "Remove the caption" }).click();
    await expect(page.getByText("Caption removed")).toBeVisible();
    await expect(reviewDialog.getByText("Removed: the guest can't write another on this photo.")).toBeVisible();
    await expect(reviewDialog.getByText(/Rude words/)).toHaveCount(0);
    expect(await own()).toMatchObject({ id, status: "visible", captionEditable: false });
    // Still removed after a reload: the admin hears of it without the text.
    await page.keyboard.press("Escape");
    await page.reload();
    await page.locator("[data-tile]").dblclick();
    await expect(reviewDialog.getByText("Removed: the guest can't write another on this photo.")).toBeVisible();

    // The hosts write their own instead (typing "c" or "h" in the field is typing): theirs to keep.
    await reviewDialog.getByRole("button", { name: "Write one" }).click();
    await reviewDialog.getByLabel("Caption").fill("chocolate cake");
    await reviewDialog.getByLabel("Caption").press("Enter");
    await expect(page.getByText("Caption saved")).toBeVisible();
    await expect(reviewDialog.getByText("chocolate cake")).toBeVisible();
    expect(await own()).toMatchObject({ status: "visible", caption: "chocolate cake", captionEditable: false });
    expect((await guest.patch(`/api/e/${event.slug}/photos/${id}`, { data: { caption: "Rude words again" } })).status()).toBe(403);
    expect(alerted).toBe(false);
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

  test("the review's buttons stay in the window, with or without a caption, at every size", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre" });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const plain = await guest.post(`/api/e/${event.slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } });
    expect(plain.status()).toBe(201);
    // The longest caption there is, waiting: the tallest caption panel, with its approve and hide buttons.
    await uploadWithCaption(guest, event.slug, "A very long caption about the evening, ".repeat(4).slice(0, 140));

    await signInPage(page, baseURL!);
    for (const size of [{ width: 1024, height: 768 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await page.goto(`/admin/events/${event.id}?tab=photos`);
      await expect(page.locator("[data-tile]")).toHaveCount(2);
      await page.locator("[data-tile]").first().dblclick();
      const review = page.getByRole("dialog").first();
      const caption = review.getByText(/^A very long caption/);
      // Both photos were sent within the same second: which one comes first is
      // up to their ids, so the review starts on either.
      await expect(review.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
      const labels = (await caption.count()) ? ["with a caption", "without a caption"] : ["without a caption", "with a caption"];
      for (const [i, label] of labels.entries()) {
        if (label === "with a caption") await expect(caption).toBeVisible();
        else await expect(caption).toHaveCount(0);
        // Fully inside the window, without scrolling anything.
        for (const name of ["Approve", "Hide", "Delete"]) {
          const button = review.getByRole("button", { name, exact: true });
          const box = (await button.boundingBox())!;
          expect(box.y, `${name} ${label} at ${size.width}`).toBeGreaterThanOrEqual(0);
          expect(box.y + box.height, `${name} ${label} at ${size.width}`).toBeLessThanOrEqual(size.height);
        }
        expect(await review.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), `no scrolling ${label} at ${size.width}`).toBe(true);
        if (i === 0) await page.keyboard.press("ArrowRight");
      }
      await page.keyboard.press("Escape");
    }
  });

  test("the live wall shows approved captions once the hosts ask for them", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const guest = await client(baseURL!);
    await uploadWithCaption(guest, event.slug, "Uncle Tom's speech");

    await page.setViewportSize({ width: 1440, height: 900 });
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}/wall`);
    await expect(page.locator("main img").first()).toBeVisible();
    await expect(page.getByText("Uncle Tom's speech")).toHaveCount(0);

    await host.patch(`/api/admin/events/${event.id}`, { data: { wallStyle: { showCaptions: true } } });
    await page.reload();
    const words = page.getByText("Uncle Tom's speech", { exact: true });
    await expect(words).toBeVisible();
    // Big enough to read from the back of the room.
    expect(Number.parseFloat(await words.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(20);

    // A long caption doesn't widen the print: it wraps within the photo's width, two lines at most.
    await guest.patch(`/api/e/${event.slug}/photos/${(await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos[0].id}`, {
      data: { caption: "The whole table 4 dancing under the garden lights while uncle Tom finishes his very long speech about the old days" },
    });
    await page.reload();
    const long = page.getByText(/^The whole table 4/);
    await expect(long).toBeVisible();
    const [text, shot] = [await long.boundingBox(), await page.locator("main figure img").boundingBox()];
    expect(text!.width).toBeLessThanOrEqual(shot!.width + 1);

    // Captions off for the event: none on the wall either.
    await host.patch(`/api/admin/events/${event.id}`, { data: { guestCaptions: false } });
    await page.reload();
    await expect(page.locator("main img").first()).toBeVisible();
    await expect(page.getByText(/Uncle Tom's speech/)).toHaveCount(0);
  });
});
