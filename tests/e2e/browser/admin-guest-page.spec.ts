import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent } from "../helpers";

test.describe("custom guest page in the admin", () => {
  test("the hosts style their page with a live preview, save it, and guests get it", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: "Garden party" });
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=page`);

    await expect(page.getByRole("link", { name: "Guest page" })).toHaveAttribute("aria-current", "page");
    const enabled = page.getByRole("switch", { name: "Use a custom guest page" });
    await expect(enabled).toHaveAttribute("aria-checked", "false");
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("heading", { level: 1, name: "Garden party" }).first()).toBeAttached();

    // A preset fills the fonts and the layout; the preview follows before saving.
    await page.getByText("Festive", { exact: true }).click();
    await expect(page.getByLabel("Title font")).toHaveValue("pacifico");
    await page.getByLabel("Title", { exact: true }).fill("Anna & Tom");
    await page.getByLabel("Button text").fill("Snap away");
    const lightTitle = preview.locator('[data-preview="light"] h1');
    await expect(lightTitle).toHaveText("Anna & Tom");
    expect(await lightTitle.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("GR Pacifico");
    await expect(preview.locator('[data-preview="light"]').getByText("Snap away")).toBeVisible();

    // A translation: the preview shows the language being written.
    await page.getByLabel("Language", { exact: true }).selectOption("fr");
    await page.getByLabel("Title", { exact: true }).fill("Anna et Tom");
    await expect(lightTitle).toHaveText("Anna et Tom");

    // The picture is saved at once and shows in the preview.
    const picture = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 30, g: 40, b: 60 } } }).jpeg().toBuffer();
    await page.getByTestId("page-image-input").setInputFiles({ name: "garden.jpg", mimeType: "image/jpeg", buffer: picture });
    await expect(page.getByRole("button", { name: "Replace" })).toBeVisible();
    await expect.poll(() => preview.locator('[data-preview="light"] picture img').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(page.getByText(/A veil keeps text readable/)).toBeVisible();

    // Both phones side by side on a desktop: the light theme and the dark one.
    await expect(preview.locator('[data-preview="dark"] h1')).toBeVisible();
    await expect(preview.locator('[data-preview="dark"] h1')).toHaveText("Anna et Tom");
    await expect(preview.getByRole("radio", { name: "Dark" })).toBeHidden();

    await enabled.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("switch", { name: "Use a custom guest page" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Anna & Tom");

    const guestHtml = await (await (await client(baseURL!)).get(`/e/${event.slug}`)).text();
    expect(guestHtml).toContain("Anna &amp; Tom");
    expect(guestHtml).toContain("/fonts/page/pacifico-latin.v1.woff2");
  });

  test("the tab works with the keyboard alone, and its form is labelled", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=page`);
    const enabled = page.getByRole("switch", { name: "Use a custom guest page" });
    await enabled.focus();
    await page.keyboard.press("Space");
    await expect(enabled).toHaveAttribute("aria-checked", "true");
    // The preview is a picture of the page: nothing in it takes the focus.
    expect(await page.locator("[data-preview] a, [data-preview] button").evaluateAll((els) => els.every((el) => el.closest("[inert]") !== null))).toBe(true);
    for (const label of ["Title font", "Text font", "Language", "Title", "Subtitle", "Welcome message", "Button text", "Horizontal position", "Vertical position"]) {
      await expect(page.getByLabel(label, { exact: true })).toBeVisible();
    }
  });
});
