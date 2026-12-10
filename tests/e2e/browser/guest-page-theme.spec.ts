import { expect, test, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { admin, createEvent } from "../helpers";

// The narrowest phone the guest page is drawn for.
test.use({ viewport: { width: 390, height: 844 } });

async function picture(width: number, height: number, dark: boolean): Promise<Buffer> {
  const [a, b] = dark ? [{ r: 20, g: 24, b: 40 }, { r: 90, g: 60, b: 120 }] : [{ r: 250, g: 240, b: 225 }, { r: 30, g: 30, b: 30 }];
  return sharp({ create: { width, height, channels: 3, background: a } })
    .composite([{ input: { create: { width, height: Math.floor(height / 3), channels: 3, background: b } }, left: 0, top: 0 }])
    .jpeg()
    .toBuffer();
}

async function styledEvent(baseURL: string, extra: Record<string, unknown> = {}, guestPage: Record<string, unknown> = {}) {
  const host = await admin(baseURL);
  const event = await createEvent(host, { description: "Standard welcome", ...extra });
  const image = await host.post(`/api/admin/events/${event.id}/page-image/image`, { multipart: { image: { name: "p.jpg", mimeType: "image/jpeg", buffer: await picture(1600, 1000, false) } } });
  expect(image.status()).toBe(200);
  const card = await host.post(`/api/admin/events/${event.id}/page-image/card`, { multipart: { image: { name: "c.jpg", mimeType: "image/jpeg", buffer: await picture(800, 1100, true) } } });
  expect(card.status()).toBe(200);
  const res = await host.patch(`/api/admin/events/${event.id}`, {
    data: {
      guestPage: {
        enabled: true,
        preset: "festive",
        headingFont: "pacifico",
        bodyFont: "nunito",
        align: "center",
        imageMode: "background",
        focusX: 30,
        focusY: 60,
        texts: { all: { title: "Anna & Tom", subtitle: "Lyon, June 14", welcome: "Share your photos! Program: https://example.com/plan", button: "Snap away", cardAlt: "Anna and Tom are getting married" } },
        ...guestPage,
      },
    },
  });
  expect(res.status()).toBe(200);
  return event;
}

async function phone(browser: Browser, theme?: "dark" | "light"): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  if (theme) await context.addCookies([{ name: "gr_theme", value: theme, url: test.info().project.use.baseURL ?? "http://127.0.0.1" }]);
  return context.newPage();
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe("custom guest page on a phone", () => {
  test("the guest sees the hosts' picture, fonts, words, invitation and button", async ({ browser, baseURL }) => {
    const event = await styledEvent(baseURL!);
    const page = await phone(browser);
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();

    const title = page.getByRole("heading", { level: 1, name: "Anna & Tom" });
    await expect(title).toBeVisible();
    await expect(page.getByText("Lyon, June 14")).toBeVisible();
    await expect(page.getByText("Standard welcome")).toHaveCount(0);
    const link = page.getByRole("link", { name: "https://example.com/plan" });
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
    await expect(page.getByRole("button", { name: "Snap away" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Anna and Tom are getting married" })).toBeVisible();

    // The fonts the hosts picked, served by the app itself.
    expect(await title.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("GR Pacifico");
    await expect.poll(() => page.evaluate(() => document.fonts.check('16px "GR Pacifico"'))).toBe(true);

    // The background: a modern format, loaded, under a veil.
    const background = page.locator(".gp-veil").locator("xpath=..").locator("img");
    await expect.poll(() => background.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    expect(await background.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(/\/api\/e\/[^/]+\/page-image\/image\.\d+\.avif\?v=\d+$/);
    expect(await background.evaluate((img) => getComputedStyle(img).objectPosition)).toBe("30% 60%");
    const veil = await page.locator(".gp-veil").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(veil).not.toBe("rgba(0, 0, 0, 0)");

    expect(await noSideScroll(page)).toBe(true);
    // The main button stays a real touch target.
    const box = await page.getByRole("button", { name: "Snap away" }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });

  test("in the dark theme, the veil is the dark paper", async ({ browser, baseURL }) => {
    const event = await styledEvent(baseURL!);
    const page = await phone(browser, "dark");
    await page.goto(`/e/${event.slug}`);
    const veil = await page.locator(".gp-veil").evaluate((el) => getComputedStyle(el).backgroundColor);
    // #121314 at the alpha the picture needs.
    expect(veil).toMatch(/^(rgba\(18, 19, 20, 0?\.\d+\)|color\(srgb 0\.07\d* 0\.07\d* 0\.07\d* \/ 0?\.\d+\))$/);
    expect(await noSideScroll(page)).toBe(true);
  });

  test("the access code screen wears the page too", async ({ browser, baseURL }) => {
    const event = await styledEvent(baseURL!, { accessCode: "garden-party-26" }, { imageMode: "header" });
    const page = await phone(browser);
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("heading", { level: 1, name: "Anna & Tom" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "This album is private" })).toBeVisible();
    // Above the title, as a banner.
    await expect.poll(() => page.locator("header picture img").first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.getByLabel("Access code").fill("garden-party-26");
    await page.getByRole("button", { name: "Enter", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stay anonymous" })).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
  });

  test("an event that never turned the page on looks as it always did", async ({ browser, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { description: "Standard welcome" });
    const page = await phone(browser);
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();
    await expect(page.getByText("Standard welcome")).toBeVisible();
    await expect(page.getByRole("button", { name: "Take a photo" })).toBeVisible();
    await expect(page.locator(".gp-root, .gp-veil")).toHaveCount(0);
    expect(await page.evaluate(() => [...document.querySelectorAll("link, style")].some((el) => (el.textContent ?? "").includes("/fonts/page/") || (el.getAttribute("href") ?? "").includes("/fonts/page/")))).toBe(false);
  });
});
