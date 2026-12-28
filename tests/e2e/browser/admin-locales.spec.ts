import { expect, test, type Page } from "@playwright/test";
import { messages } from "../../../src/lib/i18n/messages";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

type Tree = { [key: string]: string | Tree };
const leaves = (tree: Tree, prefix = ""): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) => (typeof value === "string" ? [[`${prefix}${key}`, value] as [string, string]] : leaves(value, `${prefix}${key}.`)));

const LOCALES = ["fr", "it", "es", "de", "pt", "nl", "zh-TW"] as const;
// Hard-coded words seen in the admin before, outside the dictionary.
const SENTINELS = ["Table", "Status", "Loading…"];

/**
 * English that shouldn't show in another language: every English string the
 * locale translates differently (a missing translation, or a component using
 * the wrong one), plus the sentinels. Short words and templates are left out:
 * "ZIP" or "PNG" are the same everywhere.
 */
function englishLeaks(locale: (typeof LOCALES)[number]): string[] {
  const local = new Map(leaves(messages[locale] as unknown as Tree));
  const english = leaves(messages.en as unknown as Tree)
    .filter(([key, value]) => local.get(key) !== value && !value.includes("{") && value.length >= 5 && /[a-z]{3}/.test(value))
    .map(([, value]) => value);
  const localValues = new Set(local.values());
  // A string that is also some translation in this locale isn't a leak (e.g. "Photos" in French).
  return [...new Set([...english, ...SENTINELS])].filter((text) => !localValues.has(text));
}

/** Every visible text node, and the names given by attributes. */
async function shownText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      if (!el || el.closest("script, style, [hidden]")) continue;
      const text = node.textContent?.trim();
      if (text) out.push(text);
    }
    for (const el of document.querySelectorAll("[aria-label], [title], [placeholder]")) {
      for (const attr of ["aria-label", "title", "placeholder"]) {
        const value = el.getAttribute(attr)?.trim();
        if (value) out.push(value);
      }
    }
    return out;
  });
}

test.describe("the admin in every language and in dark", () => {
  let pages: string[];
  test.beforeAll(async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre", guestbookEnabled: true, challenges: [{ label: "Dance" }] });
    const ids = await importPhotos(host, event.id, 2);
    // The small copies are made just after the upload answers: a page opened sooner would 404 on them.
    for (const id of ids) {
      for (const v of ["thumb", "display"]) {
        await expect.poll(async () => (await host.get(`/api/media/${id}?v=${v}`)).status(), { timeout: 15_000 }).toBe(200);
      }
    }
    pages = [
      "/admin",
      "/admin/events",
      "/admin/events/new",
      ...["photos", "guestbook", "stats", "share", "settings"].map((tab) => `/admin/events/${event.id}?tab=${tab}`),
      ...["account", "team", "notifications", "data", "system"].map((area) => `/admin/settings/${area}`),
    ];
  });

  for (const locale of LOCALES) {
    test(`shows no English in ${locale}`, async ({ page, baseURL }) => {
      test.setTimeout(90_000);
      await signInPage(page, baseURL!, { locale });
      const leaks = englishLeaks(locale);
      for (const path of pages) {
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        // Settled: client panels have rendered.
        await page.waitForLoadState("networkidle");
        const found = (await shownText(page)).filter((text) => leaks.includes(text));
        expect(found, `${locale} ${path}`).toEqual([]);
      }
    });
  }

  test("every page renders in dark without a console error", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`${page.url()}: ${m.text()}`);
    });
    page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(`${page.url()}: ${r.status()} ${r.url()}`);
    });
    await signInPage(page, baseURL!, { theme: "dark" });
    for (const path of pages) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("main h1")).toBeVisible();
      await page.waitForLoadState("networkidle");
    }
    expect(errors).toEqual([]);
  });
});
