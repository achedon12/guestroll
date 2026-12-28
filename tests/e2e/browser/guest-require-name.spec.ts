import { expect, test } from "@playwright/test";
import { admin, createEvent } from "../helpers";

test.describe("an event that requires a name", () => {
  test("asks it with no way to skip, then opens the camera", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera", requireGuestName: true });
    // Skipped once while the name was optional: the hosts' rule wins now.
    await page.addInitScript((slug) => localStorage.setItem(`guestroll:skip-name:${slug}`, "1"), event.slug);
    await page.goto(`/e/${event.slug}`);

    await expect(page.getByRole("heading", { name: "What's your name?" })).toBeVisible();
    await expect(page.getByText("The hosts ask everyone for their name")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stay anonymous" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Take a photo" })).toHaveCount(0);

    // Blank: the server refuses it, and the prompt stays with why.
    await page.getByPlaceholder("Your first name").fill("   ");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Enter your name to continue." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Take a photo" })).toHaveCount(0);

    await page.getByPlaceholder("Your first name").fill("Léa");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Signed as Léa")).toBeVisible();
    await expect(page.getByRole("button", { name: "Take a photo" })).toBeEnabled();

    // Changing it offers to keep the current one, never to go anonymous.
    await page.getByRole("button", { name: "change" }).click();
    await expect(page.getByRole("button", { name: "Stay anonymous" })).toHaveCount(0);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Signed as Léa")).toBeVisible();
  });

  test("off by default: the guest can still stay anonymous", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera" });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();
    await expect(page.getByRole("button", { name: "Take a photo" })).toBeEnabled();
  });
});
