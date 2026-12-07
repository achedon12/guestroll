import { expect, test } from "@playwright/test";
import { importPhotos, signInPage, signInPageAt, startServer } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

// Runs in the "mobile" project: a phone with touch and mobile layout, where a page
// that grows wider than the screen is zoomed out instead of clipped.
test.describe("admin on a phone", () => {
  test("the selection bar fits the screen, and the page doesn't grow sideways", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 4);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=photos`);
    const tiles = page.locator("[data-tile]");
    await tiles.nth(0).tap();
    await tiles.nth(1).tap();
    await expect(page.getByText("2 selected")).toBeVisible();

    const viewport = page.viewportSize()!;
    // The last control of the bar (clear the selection) is fully on screen.
    const clear = page.getByRole("button", { name: "Cancel" });
    await expect(clear).toBeInViewport({ ratio: 1 });
    const box = (await clear.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    // The secondary actions sit under "More", not in the bar.
    await expect(page.getByRole("button", { name: "Favorite", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Approve" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Delete" })).toBeInViewport({ ratio: 1 });
    // The review button is a full touch target on a phone.
    const review = (await page.getByRole("button", { name: /^Review full size: / }).first().boundingBox())!;
    expect(Math.min(review.width, review.height)).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  /**
   * The card waits until no photo of the instance is pending: a server of its
   * own, so what other tests leave waiting doesn't hide it.
   */
  test.describe("support links", () => {
    let server: Awaited<ReturnType<typeof startServer>>;
    let eventId: string;
    test.beforeAll(async () => {
      server = await startServer(7);
      const host = await admin(server.url);
      eventId = (await createEvent(host)).id;
      await importPhotos(host, eventId, 20);
      expect((await host.post(`/api/admin/events/${eventId}/end`)).ok()).toBe(true);
    });
    test.afterAll(() => server?.stop());

    for (const width of [320, 390]) {
      test(`the footer and the card fit at ${width} px in every language, with full touch targets`, async ({ page, context }) => {
        await page.setViewportSize({ width, height: 844 });
        await signInPageAt(page, server.url);
        const card = page.locator("[data-support-card]");
        const footer = page.getByRole("contentinfo");
        for (const locale of ["en", "fr", "it", "es", "de"]) {
          await context.addCookies([{ name: "gr_locale", value: locale, url: server.url }]);
          await page.goto(`${server.url}/admin/events/${eventId}?tab=share`);
          await expect(card).toHaveCount(1);
          const targets = [...(await card.locator("a, button").all()), ...(await footer.locator("a").all())];
          expect(targets.length).toBe(8);
          for (const target of targets) {
            const box = (await target.boundingBox())!;
            expect(box.height, `${locale}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
            expect(box.x + box.width, `${locale}: ${await target.innerText()}`).toBeLessThanOrEqual(width);
          }
          // A separator stays on the line of the link before it: no line of the footer starts with "·".
          const separators = await footer.locator("[data-separator]").evaluateAll((dots) =>
            dots.map((dot) => {
              const middle = (r: DOMRect) => r.top + r.height / 2;
              const link = dot.previousElementSibling as HTMLElement;
              return Math.abs(middle(dot.getBoundingClientRect()) - middle(link.getBoundingClientRect()));
            }),
          );
          expect(separators.length).toBe(2);
          // Same line: centred together. On the next line they would be a 44 px line apart.
          for (const gap of separators) expect(gap, locale).toBeLessThan(4);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), locale).toBeLessThanOrEqual(0);
        }

        await context.addCookies([{ name: "gr_locale", value: "fr", url: server.url }]);
        await page.goto(`${server.url}/admin/events/${eventId}?tab=share`);
        await card.getByRole("button", { name: "Plus tard" }).click();
        await expect(card).toHaveCount(0);
        for (const url of ["/admin", "/admin/settings/account"]) {
          await page.goto(server.url + url);
          await expect(footer.locator("a[data-support]")).toHaveCount(3);
          await expect(card).toHaveCount(0);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        }
      });
    }
  });
});
