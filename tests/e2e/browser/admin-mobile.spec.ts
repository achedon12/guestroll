import { devices, expect, test, type Page } from "@playwright/test";
import { importPhotos, signInPage, signInPageAt, startServer } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload, uniqueSuffix } from "../helpers";

/** Every section a long page lists in its "Jump to" picker is reached by picking it. */
async function jumpThroughEverySection(page: Page) {
  const picker = page.getByRole("combobox", { name: "Jump to" });
  await expect(picker).toBeVisible();
  const ids = await picker.locator("option").evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  expect(ids.length).toBeGreaterThan(3);
  for (const id of ids) {
    await picker.selectOption(id);
    await expect(page.locator(`[id="${id}"]`)).toBeInViewport();
    // The picker stays under the top bar, ready for the next jump.
    await expect(picker).toBeInViewport();
  }
}

// Runs in the "mobile" project: a phone with touch and mobile layout, where a page
// that grows wider than the screen is zoomed out instead of clipped.
/** The top bar never scrolls, in either direction, and each of its links is a full touch target. */
async function expectBarFits(page: Page, label: string) {
  const header = page.getByRole("banner");
  await expect(header).toBeVisible();
  for (const [name, box] of [
    ["header", header],
    ["nav", header.locator("nav")],
  ] as const) {
    const size = await box.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight, x: getComputedStyle(el).overflowX, y: getComputedStyle(el).overflowY }));
    expect(size.sw, `${label}: ${name} scrolls sideways`).toBeLessThanOrEqual(size.cw);
    expect(size.sh, `${label}: ${name} scrolls up and down`).toBeLessThanOrEqual(size.ch);
    // Not a scroll container at all: a phone could still drag one by a pixel.
    expect([size.x, size.y], `${label}: ${name} overflow`).toEqual(["visible", "visible"]);
  }
  const links = await header.locator("nav a").all();
  expect(links.length).toBe(3);
  for (const link of [...links, header.getByRole("button", { name: /./ }).last()]) {
    const box = (await link.boundingBox())!;
    expect(Math.min(box.width, box.height), `${label}: ${await link.getAttribute("title")}`).toBeGreaterThanOrEqual(44);
    await expect(link).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test.describe("admin on a phone", () => {
  test("the top bar never scrolls and its links are full touch targets, at 320 to 412 px, in every language, for owners and organizers", async ({ page, baseURL, browser }) => {
    test.setTimeout(180_000);
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const email = `bar.${uniqueSuffix(6)}@example.test`;
    const res = await host.post("/api/admin/accounts", { data: { email, name: "Bar Org", role: "organizer", eventIds: [event.id] } });
    expect(res.status()).toBe(201);
    const { password } = await res.json();
    // A phone of its own for the organizer, beside the owner's.
    const organizer = await browser.newPage({ ...devices["Pixel 7"], baseURL });
    const signed = await organizer.request.post("/api/admin/login", { data: { email, password }, headers: { Origin: baseURL! } });
    expect(signed.ok()).toBe(true);

    for (const [who, p] of [
      ["owner", page],
      ["organizer", organizer],
    ] as const) {
      for (const locale of ["fr", "en", "de", "es", "it", "pt", "nl", "zh-TW"]) {
        if (who === "owner") await signInPage(p, baseURL!, { locale });
        else await p.context().addCookies([{ name: "gr_locale", value: locale, url: baseURL! }]);
        for (const width of [320, 360, 390, 412]) {
          await p.setViewportSize({ width, height: 800 });
          await p.goto(`/admin/events/${event.id}?tab=photos`);
          await expectBarFits(p, `${who} ${locale} ${width}`);
        }
      }
    }
    await organizer.close();
  });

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

  test("the share and settings tabs reach every section through Jump to, with no outline hidden away", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    for (const tab of ["share", "settings"]) {
      await page.goto(`/admin/events/${event.id}?tab=${tab}`);
      await jumpThroughEverySection(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    }
  });

  test("no event tab or settings page grows sideways or spills out of a card, at 320 and 390 px, in every language", async ({ page, baseURL }) => {
    test.setTimeout(240_000);
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await importPhotos(host, event.id, 1);
    const paths = [
      ...["photos", "stats", "share", "settings"].map((tab) => `/admin/events/${event.id}?tab=${tab}`),
      ...["account", "team", "notifications", "data", "system"].map((area) => `/admin/settings/${area}`),
    ];
    for (const locale of ["fr", "de", "es", "it", "en", "pt", "nl", "zh-TW"]) {
      await signInPage(page, baseURL!, { locale });
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 700 });
        for (const path of paths) {
          await page.goto(path);
          await page.waitForLoadState("networkidle");
          // Folded controls count too: open the QR designer's.
          const customize = page.locator("button[aria-controls][aria-expanded=false]").filter({ has: page.locator("svg.lucide-chevron-down") });
          if (path.endsWith("tab=share")) {
            await customize.first().click();
            // The designer's title wraps at most once beside its save button.
            const title = page.locator("div.space-y-6:has(> button[aria-controls]) > div:first-child > h3");
            const lines = await title.evaluate((h) => h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight));
            expect(lines, `${locale} ${width} QR title lines`).toBeLessThanOrEqual(2.1);
          }
          const spills = await page.evaluate((screen) => {
            const scrolls = (el: Element) => ["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(el).overflowX);
            const out: string[] = [];
            for (const el of document.querySelectorAll("main *")) {
              const box = el.getBoundingClientRect();
              if (!box.width || !box.height) continue;
              // Rows that scroll sideways on purpose (tabs, segmented controls) hold their overflow.
              let parent = el.parentElement;
              let inScroller = false;
              while (parent && parent !== document.body) {
                if (scrolls(parent)) inScroller = true;
                parent = parent.parentElement;
              }
              if (inScroller) continue;
              const card = el.parentElement?.closest(".rounded-xl.bg-surface.ring-1");
              const edge = card ? card.getBoundingClientRect().right : screen;
              if (box.right > edge + 1) out.push(`${el.tagName} "${(el.textContent ?? "").trim().slice(0, 30)}" ends at ${Math.round(box.right)} > ${Math.round(edge)}`);
              // A choice whose label is cut ("Círculo" past its own edge).
              if (el.matches("[role=radio], [role=tab]") && el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName} "${(el.textContent ?? "").trim()}" is cut (${el.scrollWidth} > ${el.clientWidth})`);
            }
            return out.slice(0, 5);
          }, width);
          expect(spills, `${locale} ${width} ${path}`).toEqual([]);
          // Against the screen, not innerWidth: a phone zooms out to fit a page that grew.
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `${locale} ${width} ${path}`).toBeLessThanOrEqual(width);
        }
      }
    }
  });

  test("the QR designer folds its controls, and the ended event's tab starts with what comes after", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    // The code and its downloads stay in sight; the controls wait behind one button.
    await expect(page.getByRole("link", { name: "PNG" })).toBeVisible();
    const customize = page.getByRole("button", { name: "Customize the design" });
    await expect(customize).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("radiogroup", { name: "Dots" })).toBeHidden();
    await customize.click();
    await expect(customize).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("radiogroup", { name: "Dots" })).toBeVisible();

    expect((await host.post(`/api/admin/events/${event.id}/end`)).ok()).toBe(true);
    // Back at the top first: the click above scrolled down to the designer, and a reload puts the
    // page back where it was, where the section on screen (rightly) is the invitation one.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.reload();
    await expect(page.locator("[data-jump]")).toHaveValue("share-after");
    await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("After the event");
  });

  test("the event tabs keep the current one in view, fade where more hide, and name the pending count", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre", guestbookEnabled: true });
    const guest = await client(baseURL!);
    await joinAndUpload(guest, event.slug, 2);
    // German: the longest labels.
    await signInPage(page, baseURL!, { locale: "de" });
    await page.goto(`/admin/events/${event.id}?tab=settings`);
    const tabs = page.getByRole("navigation", { name: /./ }).filter({ has: page.locator('a[href="?tab=photos"]') });
    // Whole but for the 1 px of underline the row clips.
    await expect(tabs.getByRole("link", { name: "Einstellungen" })).toBeInViewport({ ratio: 0.9 });
    await expect(tabs).toHaveAttribute("data-fade-start", "true");
    await expect(tabs.locator('a[href="?tab=photos"]')).toHaveAccessibleName(/Fotos.*2 ausstehend/);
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
        for (const locale of ["en", "fr", "it", "es", "de", "pt", "nl", "zh-TW"]) {
          await context.addCookies([{ name: "gr_locale", value: locale, url: server.url }]);
          await page.goto(`${server.url}/admin/events/${eventId}?tab=share`);
          await expect(card).toHaveCount(1);
          const targets = [...(await card.locator("a, button").all()), ...(await footer.locator("a").all())];
          // Feedback, three platforms, Later, Don't show again, and the footer's three links.
          expect(targets.length).toBe(9);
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

        // The support card put off in this browser, the dashboard shows the anonymous statistics notice instead:
        // it fits too, in every language, with full touch targets and nothing past its edge.
        const stats = page.locator("[data-stats-card]");
        for (const locale of ["en", "fr", "it", "es", "de", "pt", "nl", "zh-TW"]) {
          await context.addCookies([{ name: "gr_locale", value: locale, url: server.url }]);
          await page.goto(`${server.url}/admin`);
          await expect(stats).toHaveCount(1);
          const edge = (await stats.boundingBox())!;
          const targets = await stats.locator("a, button").all();
          expect(targets.length).toBe(3);
          for (const target of targets) {
            const box = (await target.boundingBox())!;
            const label = `${locale} ${width}: ${await target.innerText()}`;
            expect(box.height, label).toBeGreaterThanOrEqual(44);
            expect(box.x + box.width, label).toBeLessThanOrEqual(Math.min(width, edge.x + edge.width));
            // The whole label shows: nothing cut inside the button.
            expect(await target.evaluate((el) => el.scrollWidth - el.clientWidth), label).toBeLessThanOrEqual(1);
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `${locale} ${width}`).toBeLessThanOrEqual(width);
        }
      });
    }
  });
  test("buttons, fields, filters and the theme switch are full touch targets", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await signInPage(page, baseURL!);
    for (const path of ["/admin", "/admin/settings/team", "/admin/settings/account", `/admin/events/${event.id}?tab=photos`, `/admin/events/${event.id}?tab=share`]) {
      await page.goto(path);
      await expect(page.locator("main h1")).toBeVisible();
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("main :is(.btn, .field, [role=tablist] > button, [role=radiogroup] > button)")]
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ name: el.textContent?.trim() || el.getAttribute("aria-label") || el.tagName, height: el.getBoundingClientRect().height }))
          .filter((el) => el.height < 44),
      );
      expect(small, path).toEqual([]);
    }
  });
});
