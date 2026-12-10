import fs from "node:fs";
import { expect, test } from "@playwright/test";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

const ZONE = "Europe/Paris";
test.use({ timezoneId: ZONE });

/** Wall-clock day and time in Paris, as the date and time inputs take them. */
function paris(ms: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

test.describe("moments and the photo book", () => {
  test("the hosts write a programme, filter by moment, then make, download and delete a book", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: "Julie & Thomas" });
    await importPhotos(host, event.id, 3);
    await signInPage(page, baseURL!);

    // No programme yet: no moment filter anywhere.
    await page.goto(`/admin/events/${event.id}`);
    await expect(page.getByRole("list", { name: "Photos" }).locator("[data-tile]")).toHaveCount(3);
    await expect(page.getByLabel("Filter by moment")).toHaveCount(0);

    // Two moments: the photos were just sent, during "Party"; "Ceremony" was hours ago.
    await page.goto(`/admin/events/${event.id}?tab=settings`);
    const section = page.locator("#moments");
    const now = Date.now();
    const rows = section.getByRole("list", { name: "Moments of the programme" }).getByRole("listitem");
    for (const [label, from, to] of [
      ["Ceremony", now - 6 * 3_600_000, now - 5 * 3_600_000],
      ["Party", now - 3_600_000, now + 3_600_000],
    ] as const) {
      await section.getByRole("button", { name: "Add a moment" }).click();
      const row = rows.last();
      await row.getByRole("textbox", { name: "Name", exact: true }).fill(label);
      await row.getByLabel("Day", { exact: true }).fill(paris(from).date);
      await row.getByLabel("Start", { exact: true }).fill(paris(from).time);
      await row.getByLabel("End", { exact: true }).fill(paris(to).time);
    }
    // A new programme is read in the hosts' own zone.
    await expect(section.getByLabel("Time zone")).toHaveValue(ZONE);
    await section.getByRole("button", { name: "Save the programme" }).click();
    await expect(page.getByText("Programme saved")).toBeVisible();
    await expect(rows.nth(1)).toContainText("3 photos");

    // The photos tab filters by moment, with counts.
    await page.goto(`/admin/events/${event.id}`);
    const filter = page.getByLabel("Filter by moment");
    await expect(filter.locator("option")).toHaveText(["All moments", "Ceremony (0)", "Party (3)", "Other moments (0)"]);
    const tiles = page.getByRole("list", { name: "Photos" }).locator("[data-tile]");
    await filter.selectOption({ label: "Ceremony (0)" });
    await expect(page.getByText("No photos here.")).toBeVisible();
    await filter.selectOption({ label: "Party (3)" });
    await expect(tiles).toHaveCount(3);

    // The ZIP can go by moment, and the book is made from the share tab.
    await page.goto(`/admin/events/${event.id}?tab=share`);
    await expect(page.getByRole("switch", { name: "One folder per moment" })).toBeVisible();
    const card = page.getByRole("group", { name: "Photo book (PDF)" });
    await card.getByLabel("Format").selectOption({ label: "A5 landscape" });
    // An empty moment can't make a book on its own: "Party" unticked leaves nothing.
    await card.getByRole("checkbox", { name: "Party" }).uncheck();
    await card.getByRole("button", { name: "Create the book" }).click();
    await expect(card.getByText("No published photo matches this choice.")).toBeVisible();
    await card.getByRole("checkbox", { name: "Party" }).check();
    await card.getByRole("button", { name: "Create the book" }).click();

    const books = card.getByRole("list", { name: "Photo books" }).getByRole("listitem");
    await expect(books).toHaveCount(1);
    await expect(books.first().getByText("Ready")).toBeVisible({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent("download"), books.first().getByRole("button", { name: "Download" }).click()]);
    expect(download.suggestedFilename()).toBe("book-julie-thomas-a5-landscape.pdf");
    const pdf = fs.readFileSync((await download.path())!).subarray(0, 5).toString("latin1");
    expect(pdf).toBe("%PDF-");

    await books.first().getByRole("button", { name: "Delete the book" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete the book" }).click();
    await expect(books).toHaveCount(0);
  });
});
