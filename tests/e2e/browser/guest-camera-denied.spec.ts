import { expect, test } from "@playwright/test";
import { admin, createEvent, photo } from "../helpers";

// A REAL refusal by the browser itself, as after a guest's "Block": the fake
// camera without the fake prompt (which says yes to everything). Local Chrome
// only: Chromium's headless shell, used in CI, has no permission prompt and
// answers NotSupportedError whatever the permission. The same path, stubbed so it
// runs in every browser, is in guest-camera.spec.ts. A file of its own, since
// launch flags hold for a whole browser.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream"] } });

test.describe("camera on arrival, refused by Chrome itself", () => {
  test("the shutter opens the camera app, and allowing it again brings the camera back", async ({ page, context, baseURL, browserName }) => {
    test.skip(browserName !== "chromium" || test.info().project.use.channel !== "chrome", "needs Chrome's permission prompt (local runs)");
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Browser.setPermission", { permission: { name: "camera" }, setting: "denied", origin: new URL(baseURL!).origin });

    await page.goto(`/e/${event.slug}`);
    const camera = page.locator("[data-camera]");
    await expect(camera).toHaveAttribute("data-camera", "fallback-denied");
    await expect(page.getByText("Camera access is blocked, so the shutter opens your camera app.")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();

    // Allowed again in the site settings: one tap brings the camera back.
    await context.grantPermissions(["camera"]);
    await page.getByRole("button", { name: "Try the camera again" }).click();
    await expect(camera).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
  });
});
