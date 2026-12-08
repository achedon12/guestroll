import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

const SECTIONS = ["Invite guests", "During the event", "After the event", "Careful"];

test.describe("the QR & sharing tab", () => {
  test("is four sections with an outline, and one main button per section at most", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);

    const headings = page.getByRole("heading", { level: 2 });
    await expect(headings).toHaveText(SECTIONS);
    const outline = page.getByRole("navigation", { name: "Sections", exact: true });
    await expect(outline.getByRole("link")).toHaveText(SECTIONS);

    // The outline follows the page: a click lands on the section and marks it at once.
    await outline.getByRole("link", { name: "After the event" }).click();
    await expect(page.getByRole("heading", { name: "After the event" })).toBeInViewport();
    await expect(outline.getByRole("link", { name: "After the event" })).toHaveAttribute("aria-current", "location");
    // The last section is too short to reach the reading line: at the bottom of the page, it's the one.
    await outline.getByRole("link", { name: "Careful" }).click();
    await expect(outline.getByRole("link", { name: "Careful" })).toHaveAttribute("aria-current", "location");
    await page.mouse.wheel(0, -400);
    await page.mouse.wheel(0, 2_000);
    await expect(outline.getByRole("link", { name: "Careful" })).toHaveAttribute("aria-current", "location");

    for (const name of SECTIONS) {
      const section = page.getByRole("region", { name });
      // Primary buttons are the only ones filled with the event's color.
      const primaries = await section.locator("a, button").evaluateAll((els) => els.filter((el) => /(^|\s)bg-accent(\s|$)/.test(el.className)).length);
      expect(primaries, name).toBeLessThanOrEqual(1);
    }
    // The destructive one stands alone, away from the poster.
    await expect(page.getByRole("region", { name: "Careful" }).getByRole("button")).toHaveText(["Generate a new link"]);
  });

  test("ending the event asks first, with the keyboard, and gives focus back", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const end = page.getByRole("button", { name: "End the event now" });
    await end.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "End the event now?" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(end).toBeFocused();
    expect((await (await host.get(`/api/admin/events/${event.id}`)).json()).event.endedAt).toBeNull();

    await end.click();
    await dialog.getByRole("button", { name: "End the event now" }).click();
    await expect(page.getByText(/^Ended /)).toBeVisible();
    expect((await (await host.get(`/api/admin/events/${event.id}`)).json()).event.endedAt).not.toBeNull();
    // The sections stay where they were until the next visit: the result is in view, with the focus.
    const outcome = page.locator("[data-end-result]");
    await expect(outcome).toBeInViewport();
    await expect(outcome).toBeFocused();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(SECTIONS);

    // Once it's over, what comes after is what the hosts come for: first.
    await page.reload();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(["After the event", "Invite guests", "During the event", "Careful"]);
  });

  test("on a computer, no choice breaks a word in two", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    for (const locale of ["en", "de", "fr"]) {
      await signInPage(page, baseURL!, { locale });
      for (const width of [1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/admin/events/${event.id}?tab=share`);
        await page.waitForLoadState("networkidle");
        // Each word of each choice sits on one line ("Round / ed" was the bug).
        const split = await page.evaluate(() => {
          const out: string[] = [];
          for (const option of document.querySelectorAll("main [role=radio], main [role=tab]")) {
            const walker = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              for (const match of (node.textContent ?? "").matchAll(/\S+/g)) {
                const range = document.createRange();
                range.setStart(node, match.index!);
                range.setEnd(node, match.index! + match[0].length);
                const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
                if (lines.size > 1) out.push(`"${match[0]}" in "${option.textContent}"`);
              }
            }
          }
          return out;
        });
        expect(split, `${locale} ${width}`).toEqual([]);
      }
    }
  });

  for (const width of [390, 1440]) {
    test(`at ${width} px, ending the event keeps its result in view with the focus`, async ({ page, baseURL }) => {
      const event = await createEvent(await admin(baseURL!));
      await page.setViewportSize({ width, height: width < 400 ? 844 : 900 });
      await signInPage(page, baseURL!);
      await page.goto(`/admin/events/${event.id}?tab=share`);
      await page.getByRole("button", { name: "End the event now" }).click();
      await page.getByRole("dialog", { name: "End the event now?" }).getByRole("button", { name: "End the event now" }).click();
      const outcome = page.locator("[data-end-result]");
      await expect(outcome).toHaveText(/^Summary: /);
      await expect(page.getByText(/^Ended /)).toBeVisible();
      await expect(outcome).toBeInViewport();
      await expect(outcome).toBeFocused();
    });
  }

  test("the album says it's preparing, and a double click renders it once", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 2);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);

    // Downloads bypass Playwright's request events: count the downloads the page starts instead.
    await page.addInitScript(() => {
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.href.includes("/album?")) (window as unknown as { albumRequests: number }).albumRequests = ((window as unknown as { albumRequests?: number }).albumRequests ?? 0) + 1;
        return click.call(this);
      };
    });
    await page.reload();
    const button = page.getByRole("button", { name: "Download the PDF" });
    const download = page.waitForEvent("download");
    await button.dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Preparing your PDF…" })).toBeVisible();
    await expect(button).toBeDisabled();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
    await expect(page.getByRole("status").filter({ hasText: "Download started" })).toBeVisible();
    await expect(button).toBeEnabled();
    expect(await page.evaluate(() => (window as unknown as { albumRequests?: number }).albumRequests)).toBe(1);
  });

  test("a refused download says why, and the ZIP card downloads the photos", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const empty = await createEvent(host);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${empty.id}?tab=share`);
    // A refusal saves nothing: no album.json or archive.json in Downloads. The browser
    // opens a download for the click and cancels it on the empty answer.
    const saved: Promise<string | null>[] = [];
    page.on("download", (d) => saved.push(d.failure()));
    await page.getByRole("button", { name: "Download the PDF" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No photos to put in the album yet." })).toBeVisible();
    await page.getByRole("button", { name: "Download the ZIP" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No photos to put in the ZIP yet." })).toBeVisible();
    // Signed out meanwhile: the session, not a password, is what to fix.
    await page.context().clearCookies({ name: "gr_admin" });
    await page.getByRole("button", { name: "Download the PDF" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Your session ended. Sign in again, then retry." })).toBeVisible();
    expect(await Promise.all(saved)).toEqual(["canceled", "canceled", "canceled"]);
    await signInPage(page, baseURL!);

    const event = await createEvent(host);
    await importPhotos(host, event.id, 1);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const zip = page.getByRole("region", { name: "After the event" }).getByRole("button", { name: "Download the ZIP" });
    const download = page.waitForEvent("download");
    await zip.click();
    expect((await download).suggestedFilename()).toMatch(/\.zip$/);
    await expect(page.getByRole("status").filter({ hasText: "Download started" })).toBeVisible();
  });
});
