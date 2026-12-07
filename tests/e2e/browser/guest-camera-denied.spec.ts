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
    // Chromium's headless shell (CI) has no permission prompt to answer: it says
    // NotSupportedError where Chrome says NotAllowedError. Read it as the refusal it stands for.
    await page.addInitScript(() => {
      const devices = navigator.mediaDevices;
      const original = devices.getUserMedia.bind(devices);
      devices.getUserMedia = (c) => original(c).catch((e: Error) => Promise.reject(e.name === "NotSupportedError" ? new DOMException("Permission denied", "NotAllowedError") : e));
    });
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
    const retry = page.getByRole("button", { name: "Try the camera again" });
    await expect(retry).toBeVisible();
    // The headless shell can't open a camera without the fake prompt, even when allowed: Chrome checks the rest.
    const canOpen = await page.evaluate(() =>
      navigator.mediaDevices.getUserMedia({ video: true }).then(
        (s) => (s.getTracks().forEach((t) => t.stop()), true),
        () => false,
      ),
    );
    if (!canOpen) return;
    await retry.click();
    await expect(camera).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
  });
});
