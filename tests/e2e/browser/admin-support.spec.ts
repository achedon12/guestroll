import { expect, test, type Page } from "@playwright/test";
import { importPhotos, signInPage, signInPageAt, startServer } from "../adminHelpers";
import { admin, client, createEvent, joinAndUpload, uniqueSuffix } from "../helpers";

const SUPPORT_MIN_PHOTOS = 20;
const SUPPORT_HOSTS = /ko-fi\.com|paypal\.(me|com)|github\.com\/sponsors/;

/** Every link on the page that goes to a donation platform, or is marked as one. */
async function donationLinks(page: Page) {
  return page.locator("a").evaluateAll((links, pattern) => links.filter((a) => new RegExp(pattern).test((a as HTMLAnchorElement).href) || a.hasAttribute("data-support")).map((a) => (a as HTMLAnchorElement).href), SUPPORT_HOSTS.source);
}

test.describe("support links in the admin", () => {
  test("a discreet footer on every page of the panel, links in a new tab", async ({ page, baseURL }) => {
    await signInPage(page, baseURL!);
    for (const url of ["/admin", "/admin/events", "/admin/settings/account"]) {
      await page.goto(url);
      const footer = page.getByRole("contentinfo");
      await expect(footer.getByText("Guestroll is free and open source.")).toBeVisible();
      const links = footer.locator("a[data-support]");
      expect(await links.evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href))).toEqual([
        "https://ko-fi.com/achedon12",
        "https://www.paypal.me/achedon12",
        "https://github.com/sponsors/achedon12",
      ]);
      for (const link of await links.all()) {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      }
      await expect(footer.getByRole("link", { name: "Support the project: Ko-fi (opens in a new tab)" })).toBeVisible();
    }
    // Settings → System, for the owner: the same links as buttons, under About.
    await page.goto("/admin/settings/system");
    await expect(page.locator("#support a[data-support]")).toHaveCount(3);
  });

  test("nothing on the live wall or the poster", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await signInPage(page, baseURL!);
    for (const url of [`/admin/events/${event.id}/wall`, `/admin/events/${event.id}/poster`]) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      expect(await donationLinks(page)).toEqual([]);
    }
  });
});

/**
 * The card counts pending photos across the whole instance: it runs on a
 * server of its own, so photos other tests leave waiting don't hide it. The
 * tests share that server and run in order.
 */
test.describe("the support card", () => {
  test.describe.configure({ mode: "serial" });
  let server: Awaited<ReturnType<typeof startServer>>;
  let ended: { id: string; slug: string };
  test.beforeAll(async () => {
    server = await startServer(6);
  });
  test.afterAll(() => server?.stop());

  test("not while an event runs, however many photos it has", async ({ page }) => {
    const host = await admin(server.url);
    const running = await createEvent(host, { name: `Running ${uniqueSuffix()}` });
    await importPhotos(host, running.id, SUPPORT_MIN_PHOTOS + 5);
    await signInPageAt(page, server.url);
    for (const url of ["/admin", `/admin/events/${running.id}?tab=share`]) {
      await page.goto(server.url + url);
      await expect(page.getByRole("contentinfo")).toBeVisible();
      await expect(page.locator("[data-support-card]")).toHaveCount(0);
    }
  });

  test("not while a photo waits for approval, even on an event that is over; then on both pages", async ({ page }) => {
    const host = await admin(server.url);
    const event = await createEvent(host, { name: `Over ${uniqueSuffix()}`, moderation: "pre" });
    const waiting = await joinAndUpload(await client(server.url), event.slug, 2);
    await importPhotos(host, event.id, SUPPORT_MIN_PHOTOS);
    expect((await host.post(`/api/admin/events/${event.id}/end`)).ok()).toBe(true);
    ended = event;

    await signInPageAt(page, server.url);
    const card = page.locator("[data-support-card]");
    for (const url of ["/admin", `/admin/events/${event.id}?tab=share`]) {
      await page.goto(server.url + url);
      await expect(page.getByRole("contentinfo")).toBeVisible();
      await expect(card).toHaveCount(0);
    }

    // Moderation done: the card shows on the dashboard and on the event's Share tab, once per page.
    expect((await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "approve", ids: waiting } })).ok()).toBe(true);
    for (const [url, moment, heading] of [
      ["/admin", "dashboard", "Did Guestroll do the job?"],
      [`/admin/events/${event.id}?tab=share`, "eventEnded", "How did your event go?"],
    ]) {
      await page.goto(server.url + url);
      await expect(card).toHaveCount(1);
      await expect(card).toHaveAttribute("data-support-card", moment);
      await expect(card.getByRole("heading", { name: heading })).toBeVisible();
      await expect(card.locator("a[data-support]")).toHaveCount(3);
      expect(await card.evaluate((el) => el.closest("dialog, [role=dialog]") === null)).toBe(true);
      // Once the event is over, the card first asks how it went: a plain link to the project's discussion.
      const feedback = card.locator("a[data-feedback]");
      if (moment === "eventEnded") {
        await expect(feedback).toHaveCount(1);
        await expect(feedback).toHaveAttribute("href", "https://github.com/achedon12/guestroll/discussions/145");
        await expect(feedback).toHaveAttribute("target", "_blank");
        await expect(feedback).toHaveAttribute("rel", "noopener noreferrer");
        await expect(card.getByRole("link", { name: "Share your feedback (opens in a new tab)" })).toBeVisible();
      } else {
        await expect(feedback).toHaveCount(0);
      }
    }
    // Never on the Photos tab.
    await page.goto(`${server.url}/admin/events/${event.id}?tab=photos`);
    await expect(page.locator("[data-tile]").first()).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("Later hides it for 14 days, Don't show again for good; the footer stays", async ({ page, context }) => {
    await signInPageAt(page, server.url);
    await page.goto(`${server.url}/admin/events/${ended.id}?tab=share`);
    const card = page.locator("[data-support-card]");
    await expect(card).toHaveCount(1);

    // A second tab of the same browser: answering in one hides it in the other.
    const other = await context.newPage();
    await other.goto(`${server.url}/admin`);
    await expect(other.locator("[data-support-card]")).toHaveCount(1);

    await card.getByRole("button", { name: "Later" }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("contentinfo")).toBeFocused();
    await expect(page.getByRole("contentinfo").locator("a[data-support]")).toHaveCount(3);
    await expect(other.locator("[data-support-card]")).toHaveCount(0);
    await other.close();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("guestroll_support") ?? "null"));
    expect(stored.never).toBe(false);
    expect(stored.hiddenUntil - Date.now()).toBeGreaterThan(13.9 * 24 * 60 * 60 * 1000);

    await page.reload();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(card).toHaveCount(0);

    // A date years away counts as 14 days from now.
    await page.evaluate(() => localStorage.setItem("guestroll_support", JSON.stringify({ hiddenUntil: Date.now() + 1e12, never: false })));
    await page.reload();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(card).toHaveCount(0);
    const capped = await page.evaluate(() => JSON.parse(localStorage.getItem("guestroll_support") ?? "null").hiddenUntil - Date.now());
    expect(capped).toBeLessThanOrEqual(14 * 24 * 60 * 60 * 1000);

    // Fifteen days later, it may come back.
    await page.evaluate(() => localStorage.setItem("guestroll_support", JSON.stringify({ hiddenUntil: Date.now() - 1, never: false })));
    await page.reload();
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: "Don't show again" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("never for an organizer, who keeps the footer", async ({ page }) => {
    const host = await admin(server.url);
    const email = `org.${uniqueSuffix()}@example.test`;
    const res = await host.post("/api/admin/accounts", { data: { email, name: "Org", role: "organizer", eventIds: [ended.id] } });
    expect(res.status()).toBe(201);
    const { password } = await res.json();
    await signInPageAt(page, server.url, { email, password });
    for (const url of ["/admin", `/admin/events/${ended.id}?tab=share`]) {
      await page.goto(server.url + url);
      await expect(page.getByRole("contentinfo").locator("a[data-support]")).toHaveCount(3);
      await expect(page.locator("[data-support-card]")).toHaveCount(0);
    }
  });
});

/** SUPPORT_LINKS is read when the server starts: this one runs on its own server, from the same build. */
test.describe("SUPPORT_LINKS=off", () => {
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  test.afterAll(() => server?.stop());

  test("removes everything from the admin", async ({ page }) => {
    server = await startServer(5, { SUPPORT_LINKS: "off" });
    const host = await admin(server.url);
    const event = await createEvent(host);
    await importPhotos(host, event.id, SUPPORT_MIN_PHOTOS);
    expect((await host.post(`/api/admin/events/${event.id}/end`)).ok()).toBe(true);
    await signInPageAt(page, server.url);
    for (const target of ["/admin", `/admin/events/${event.id}?tab=share`, "/admin/settings/system"]) {
      await page.goto(server.url + target);
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByRole("contentinfo")).toHaveCount(0);
      await expect(page.locator("[data-support-card]")).toHaveCount(0);
      expect(await donationLinks(page)).toEqual([]);
    }
  });
});
