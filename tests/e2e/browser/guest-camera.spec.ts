import { expect, test, type Page } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, createEvent, photo } from "../helpers";

// Chromium's fake camera: a test pattern instead of a real device, two of them
// (front and back) so the switch shows, and no permission prompt. These flags
// are read when the browser starts: this file gets a browser of its own, the
// other specs of the project keep theirs.
test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream=device-count=2", "--use-fake-ui-for-media-stream"] },
  permissions: ["camera"],
});

const camera = (page: Page) => page.locator("[data-camera]");

/** Counts getUserMedia calls, to prove a page didn't ask for the camera. */
async function countCameraRequests(page: Page) {
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    if (!devices) return;
    const original = devices.getUserMedia.bind(devices);
    (window as unknown as { __cameraRequests: number }).__cameraRequests = 0;
    devices.getUserMedia = (constraints) => {
      (window as unknown as { __cameraRequests: number }).__cameraRequests++;
      return original(constraints);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __cameraRequests: number }).__cameraRequests);
}

/** Live camera tracks the page holds right now. */
const liveTracks = (page: Page) =>
  page.evaluate(() => {
    const stream = document.querySelector("video")?.srcObject as MediaStream | null | undefined;
    return stream ? stream.getTracks().filter((t) => t.readyState === "live").length : 0;
  });

test.describe("camera on arrival", () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== "chromium", "the fake camera is a Chromium flag");
  });

  test("opens by itself, and the shot goes through the upload queue", async ({ page, baseURL }) => {
    const violations: string[] = [];
    page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && violations.push(m.text()));
    const posts: string[] = [];
    // Joining the event is the page's own business; anything else sent is counted.
    page.on("request", (r) => r.method() !== "GET" && !r.url().endsWith("/join") && posts.push(r.url()));
    const host = await admin(baseURL!);
    const event = await createEvent(host, { captureMode: "camera", liveCamera: true, askGuestName: false, frame: "none" });

    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    await expect(page.getByLabel("Camera preview")).toBeVisible();
    expect(await liveTracks(page)).toBe(1);
    // Nothing leaves the phone while the camera only shows the room.
    await page.waitForTimeout(500);
    expect(posts).toEqual([]);

    const sent = page.waitForResponse((r) => r.url().includes(`/api/e/${event.slug}/photos`) && r.request().method() === "POST");
    await page.getByRole("button", { name: "Take a photo" }).click();
    expect((await sent).status()).toBe(201);
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByRole("list").last().getByRole("listitem")).toHaveCount(1);
    // One request: the photo the guest took.
    expect(posts).toHaveLength(1);
    // Still live for the next one.
    await expect(camera(page)).toHaveAttribute("data-camera", "live");

    const photos = (await (await host.get(`/api/admin/events/${event.id}/photos`)).json()).photos;
    expect(photos).toHaveLength(1);
    // The fake camera is landscape (it serves 2880×2160 for the resolution asked): the photo is what the
    // 3:4 preview showed, its centre, a 3:4 portrait.
    expect(photos[0].height).toBeGreaterThan(photos[0].width);
    expect(photos[0].width * 4).toBe(photos[0].height * 3);
    expect(violations).toEqual([]);
  });

  test("starts after the name prompt, and switches between front and back", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "both", liveCamera: true });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });

    // The library stays one tap away.
    await expect(page.getByRole("button", { name: "Choose from library" })).toBeVisible();
    // Its name says where it goes: to the front from the back camera, and back again.
    const toFront = page.getByRole("button", { name: "Switch to the front camera" });
    const box = (await toFront.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await toFront.click();
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Switch to the back camera" })).toBeVisible();
    // One camera at a time: the first was released before the second opened.
    expect(await liveTracks(page)).toBe(1);
  });

  test("fits a 320 px phone: no sideways scrolling, the shutter on screen, nothing moves when the picture arrives", async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const event = await createEvent(await admin(baseURL!), { captureMode: "both", liveCamera: true, allowVideos: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    const shutter = page.getByRole("button", { name: "Take a photo" });
    await expect(shutter).toBeVisible();
    const before = (await shutter.boundingBox())!;
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    const after = (await shutter.boundingBox())!;
    expect(after.y).toBe(before.y);
    expect(after.y + after.height).toBeLessThanOrEqual(640);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    for (const name of ["Record a video", "Choose photos or videos", "Use the camera app"]) {
      const box = (await page.getByRole("button", { name }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("lets go of the camera while the page is hidden, and takes it back", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });

    const setVisibility = (state: "hidden" | "visible") =>
      page.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { value: s, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await setVisibility("hidden");
    await expect(camera(page)).toHaveAttribute("data-camera", "paused");
    expect(await liveTracks(page)).toBe(0);
    await setVisibility("visible");
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    expect(await liveTracks(page)).toBe(1);
  });

  test("autoplay blocked: the shutter plays the preview first, so the photo isn't its stale first frame", async ({ page, baseURL }) => {
    // As in iOS Low Power Mode: the page's own play() call is refused, a later one (in the tap) works.
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      let refused = false;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        if (!refused) {
          refused = true;
          return Promise.reject(new DOMException("Autoplay blocked", "NotAllowedError"));
        }
        return play.call(this);
      };
    });
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    expect(await page.evaluate(() => document.querySelector("video")!.paused)).toBe(true);

    const sent = page.waitForResponse((r) => r.url().includes(`/api/e/${event.slug}/photos`) && r.request().method() === "POST");
    await page.getByRole("button", { name: "Take a photo" }).click();
    expect((await sent).status()).toBe(201);
    expect(await page.evaluate(() => document.querySelector("video")!.paused)).toBe(false);
    await expect(page.getByText("01", { exact: true })).toBeVisible();
  });

  test("autoplay refused even in the tap: the shutter hands over to the camera app", async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("Autoplay blocked", "NotAllowedError"));
    });
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    const input = (await chooser).element();
    expect(await input.getAttribute("capture")).toBe("environment");
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();
  });

  test("a page opened in a background tab waits to be shown before taking the camera", async ({ page, baseURL }) => {
    const requests = await countCameraRequests(page);
    await page.addInitScript(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    });
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "paused");
    // Settle: nothing asks for the camera while hidden.
    await page.waitForTimeout(500);
    expect(await requests()).toBe(0);
    expect(await liveTracks(page)).toBe(0);

    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    expect(await requests()).toBe(1);
  });

  // The refusal, the same in every browser: getUserMedia answers NotAllowedError, as after a guest's "Block".
  // guest-camera-denied.spec.ts checks a real refusal by the browser itself, in Chrome.
  test("refused: the shutter opens the camera app, and a photo still goes", async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
    });
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "fallback-denied");
    await expect(page.getByText("Camera access is blocked, so the shutter opens your camera app.")).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
    // Arriving straight into the fallback doesn't move the focus.
    await expect(camera(page)).not.toBeFocused();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    const input = (await chooser).element();
    expect(await input.getAttribute("capture")).toBe("environment");
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try the camera again" })).toBeVisible();
  });

  test("a browser without getUserMedia falls back without asking", async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
    });
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false, allowVideos: true });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "fallback-unsupported");
    await expect(page.getByText("This browser can't show the camera in the page")).toBeVisible();
    // Nothing to retry, and the usual camera-app buttons.
    await expect(page.getByRole("button", { name: "Try the camera again" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Record a video" })).toBeVisible();
  });

  test("the guest can pick the camera app, and the choice is kept", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
    await page.getByRole("button", { name: "Use the camera app" }).click();
    await expect(camera(page)).toHaveAttribute("data-camera", "fallback-chosen");
    expect(await liveTracks(page)).toBe(0);
    // The focus stays in the camera, not lost on the page.
    await expect(page.locator("[data-camera]")).toBeFocused();

    await page.reload();
    await expect(camera(page)).toHaveAttribute("data-camera", "fallback-chosen");
    await page.getByRole("button", { name: "Use the camera in the page" }).click();
    await expect(camera(page)).toHaveAttribute("data-camera", "live", { timeout: 15_000 });
  });

  test("off (the default): the page never asks for the camera", async ({ page, baseURL }) => {
    const requests = await countCameraRequests(page);
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera", askGuestName: false });
    expect(event).toBeTruthy();
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("button", { name: "Take a photo" })).toBeVisible();
    await expect(page.locator("[data-camera]")).toHaveCount(0);
    await expect(page.locator("video")).toHaveCount(0);

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    const input = (await chooser).element();
    expect(await input.getAttribute("capture")).toBe("environment");
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    expect(await requests()).toBe(0);
  });

  test("a library-only event never opens the camera, even with the setting on", async ({ page, baseURL }) => {
    const requests = await countCameraRequests(page);
    const event = await createEvent(await admin(baseURL!), { captureMode: "picker", liveCamera: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("button", { name: "Choose from library" })).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
    expect(await requests()).toBe(0);
  });

  test("closed uploads: no camera", async ({ page, baseURL }) => {
    const requests = await countCameraRequests(page);
    const event = await createEvent(await admin(baseURL!), { liveCamera: true, askGuestName: false, uploadsOpen: false });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByText("Uploads are closed. Thanks for sharing!")).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Take a photo" })).toBeDisabled();
    expect(await requests()).toBe(0);
  });

  test("the host turns it on in the event settings", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { captureMode: "camera" });
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=settings`);
    const toggle = page.getByRole("switch", { name: "Open the camera on arrival" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved")).toBeVisible();
    const saved = (await (await host.get(`/api/admin/events/${event.id}`)).json()).event;
    expect(saved.liveCamera).toBe(true);
  });
});
