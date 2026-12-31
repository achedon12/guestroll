import { expect, test } from "@playwright/test";
import { readableButton } from "../../../src/lib/color";
import { expectAccessible } from "../a11y";
import { admin, client, createEvent, joinAndUpload, photo } from "../helpers";

/**
 * axe on what guests see on their phone, in both themes: the theme follows the
 * phone's own setting (no theme cookie), so `colorScheme` picks it. Reduced
 * motion: nothing is caught halfway through a transition.
 */
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibility of the guest pages, ${colorScheme} theme`, () => {
    test.use({ colorScheme, reducedMotion: "reduce" });

    test("the name prompt", async ({ page, baseURL }) => {
      const event = await createEvent(await admin(baseURL!), { name: "Julie & Thomas", eventDate: "2027-06-14", description: "Share your photos of the day" });
      await page.goto(`/e/${event.slug}`);
      await expect(page.getByRole("heading", { name: "What's your name?" })).toBeVisible();
      await expectAccessible(page, `name prompt (${colorScheme})`);
    });

    test("the guest page with a photo", async ({ page, baseURL }) => {
      const event = await createEvent(await admin(baseURL!), { name: "Julie & Thomas", eventDate: "2027-06-14" });
      await page.goto(`/e/${event.slug}`);
      await page.getByRole("button", { name: "Stay anonymous" }).click();
      await expect(page.getByRole("button", { name: "Take a photo" })).toBeVisible();
      // Sent from the page's own guest session, as the shutter would.
      const res = await page.request.post(`/api/e/${event.slug}/photos`, {
        headers: { Origin: new URL(page.url()).origin },
        multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } },
      });
      expect(res.status()).toBe(201);
      await page.reload();
      await expect(page.getByText("01", { exact: true })).toBeVisible();
      await expect(page.getByRole("list").last().getByRole("listitem")).toHaveCount(1);
      await expectAccessible(page, `guest page with a photo (${colorScheme})`);
    });

    // Pale, and a mid-tone after "Use a darker shade" in the event form.
    for (const accentColor of ["#ffe4ec", readableButton("#e0457b").background]) {
      test(`the guest page with the accent ${accentColor}`, async ({ page, baseURL }) => {
        const event = await createEvent(await admin(baseURL!), { name: "Julie & Thomas", accentColor, maxPhotosPerGuest: 24 });
        await page.goto(`/e/${event.slug}`);
        await page.getByRole("button", { name: "Stay anonymous" }).click();
        await expect(page.getByRole("button", { name: "Take a photo" })).toBeVisible();
        await expectAccessible(page, `guest page with the accent ${accentColor} (${colorScheme})`);
      });
    }

    test("the access code of a private album", async ({ page, baseURL }) => {
      const event = await createEvent(await admin(baseURL!), { accessCode: "garden-party" });
      await page.goto(`/e/${event.slug}`);
      await expect(page.getByRole("heading", { name: "This album is private" })).toBeVisible();
      await expectAccessible(page, `access code (${colorScheme})`);

      // With the error shown under the field.
      await page.getByLabel("Access code").fill("nope-nope");
      await page.getByRole("button", { name: "Enter" }).click();
      await expect(page.getByText("That code isn't right.")).toBeVisible();
      await expectAccessible(page, `access code, wrong code (${colorScheme})`);
    });

    test("a gallery link, locked then open", async ({ page, baseURL }) => {
      const host = await admin(baseURL!);
      const event = await createEvent(host, { name: "Linked album" });
      await joinAndUpload(await client(baseURL!), event.slug, 2);
      const { share, password } = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: { allowDownload: true } })).json();

      await page.goto(`/g/${share.token}`);
      await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
      await expectAccessible(page, `gallery link password (${colorScheme})`);

      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Open the album" }).click();
      await expect(page.getByText("2 photos")).toBeVisible();
      await expectAccessible(page, `gallery link album (${colorScheme})`);
    });

    test("the public home page", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectAccessible(page, `home page on a phone (${colorScheme})`);
    });
  });
}
