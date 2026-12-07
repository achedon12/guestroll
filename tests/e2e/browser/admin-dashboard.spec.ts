import { expect, test } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

test.describe("dashboard", () => {
  test("lists what needs attention first, linking to the photos waiting", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre" });
    const guest = await client(baseURL!);
    // More than other tests leave pending, so it ranks in the five shown.
    await joinAndUpload(guest, event.slug, 7);

    await page.setViewportSize({ width: 390, height: 844 });
    await signInPage(page, baseURL!);
    await page.goto("/admin");
    const attention = page.getByRole("region", { name: "Needs attention" });
    const link = attention.getByRole("listitem").filter({ hasText: event.name }).getByRole("link", { name: "7 to approve" });
    // On a phone, the first thing to do is on screen without scrolling.
    await expect(link).toBeInViewport();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/admin/events/${event.id}\\?tab=photos`));
    await expect(page.getByRole("tab", { name: "Pending 7" })).toHaveAttribute("aria-selected", "true");
  });
});
