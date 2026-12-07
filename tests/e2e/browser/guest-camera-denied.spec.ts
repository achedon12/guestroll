import { expect, test } from "@playwright/test";
import { admin, createEvent, photo } from "../helpers";

// The fake camera without the fake prompt (which says yes to everything): here
// the browser itself refuses, as after a guest's "Block". A file of its own,
// since launch flags hold for a whole browser.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream"] } });

test.describe("camera on arrival, refused", () => {
  test("the shutter opens the camera app, and a photo still goes", async ({ page, context, baseURL, browserName }) => {
    test.skip(browserName !== "chromium", "the fake camera is a Chromium flag");
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Browser.setPermission", { permission: { name: "camera" }, setting: "denied", origin: new URL(baseURL!).origin });

    await page.goto(`/e/${event.slug}`);
    const camera = page.locator("[data-camera]");
    await expect(camera).toHaveAttribute("data-camera", "fallback-denied");
    await expect(page.getByText("Camera access is blocked, so the shutter opens your camera app.")).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    const input = (await chooser).element();
    expect(await input.getAttribute("capture")).toBe("environment");
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();

    // Allowed again in the site settings: one tap brings the camera back.
    await context.grantPermissions(["camera"]);
    await page.getByRole("button", { name: "Try the camera again" }).click();
    await expect(camera).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
  });
});
