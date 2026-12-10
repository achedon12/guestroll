import { expect, test, type APIRequestContext } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent, distinctPhoto, joinAndUpload } from "../helpers";

const CHALLENGES = ["First dance", "A toast", "The cake", "Someone laughing", "Grandparents", "Shoes", "A selfie", "The DJ", "Sunset"];

/** A guest with a name who answers every challenge: a bingo, and the top of the leaderboard. */
async function champion(baseURL: string, slug: string, ids: string[], name: string) {
  const guest = await client(baseURL);
  await guest.post(`/api/e/${slug}/join`);
  await guest.post(`/api/e/${slug}/guest`, { data: { name } });
  for (const challenge of ids) {
    const res = await guest.post(`/api/e/${slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await distinctPhoto() }, challenge } });
    expect(res.status()).toBe(201);
  }
}

async function challengeIds(host: APIRequestContext, eventId: string): Promise<string[]> {
  return ((await (await host.get(`/api/admin/events/${eventId}`)).json()).event.challenges as { id: string }[]).map((c) => c.id);
}

test.describe("live games in the admin and on the wall", () => {
  test("the hosts turn the games on, run a vote from the games tab, and close it", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { challenges: CHALLENGES });
    const ids = [...(await joinAndUpload(await client(baseURL!), event.slug)), ...(await joinAndUpload(await client(baseURL!), event.slug)), ...(await joinAndUpload(await client(baseURL!), event.slug))];
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "favorite", ids } });
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=games`);

    // Every game starts off.
    for (const name of ["Show the leaderboard on the wall", "Photo bingo", "Photo of the night vote"]) {
      await expect(page.getByRole("switch", { name })).toHaveAttribute("aria-checked", "false");
    }
    await page.getByRole("switch", { name: "Photo of the night vote" }).click();
    await expect(page.getByRole("switch", { name: "Photo of the night vote" })).toHaveAttribute("aria-checked", "true");
    // A guest already at the party when the vote opens.
    const voter = await client(baseURL!);
    await voter.post(`/api/e/${event.slug}/join`);
    await page.getByRole("button", { name: "Start the vote" }).click();
    await expect(page.getByText("Live results")).toBeVisible();
    await expect(page.getByText("0 votes cast")).toBeVisible();

    expect((await voter.post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[0] } })).status()).toBe(200);
    // The tab follows the vote live.
    await expect(page.getByText("1 vote cast")).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Close the vote" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close the vote" }).click();
    await expect(page.getByText("Final results")).toBeVisible();
    await expect(page.getByText("The winner is outlined.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start the vote" })).toBeVisible();
  });

  test("the wall shows the vote, the leaderboard and the bingos among the photos", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { challenges: CHALLENGES, wallStyle: { layout: "mosaic", slideSeconds: 3 } });
    await host.patch(`/api/admin/events/${event.id}/games`, { data: { leaderboard: true, bingo: true, vote: true } });
    const ids = await challengeIds(host, event.id);
    await champion(baseURL!, event.slug, ids, "Camille");
    const photos = ((await (await host.get(`/api/admin/events/${event.id}/photos?status=visible`)).json()).photos as { id: string }[]).map((p) => p.id);
    await host.post(`/api/admin/events/${event.id}/games/vote`, { data: { source: "manual", photoIds: photos.slice(0, 3) } });

    await signInPage(page, baseURL!);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/admin/events/${event.id}/wall`);
    // While a vote is open, one slide in two is its live results.
    await expect(page.getByRole("heading", { name: "Photo of the night" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("0 votes cast")).toBeVisible();
    // The other panels take their turn too, and the photos keep showing in between.
    await expect(page.getByRole("heading", { name: "Challenge leaderboard" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Camille").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Photo bingo" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("main img").first()).toBeVisible();

    // A new bingo is announced at the top of the wall.
    await champion(baseURL!, event.slug, ids, "Zoé");
    await expect(page.getByRole("status").filter({ hasText: "Bingo! Zoé filled a line" })).toBeVisible({ timeout: 20_000 });
  });

  test("a wall without games is the wall as before", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { challenges: CHALLENGES, wallStyle: { slideSeconds: 3 } });
    await joinAndUpload(await client(baseURL!), event.slug, 2);
    const polled: string[] = [];
    page.on("request", (req) => polled.push(req.url()));
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}/wall`);
    await expect(page.locator("main img").first()).toBeVisible();
    await page.waitForTimeout(7_000);
    await expect(page.getByRole("heading", { name: /Photo of the night|Challenge leaderboard|Photo bingo/ })).toHaveCount(0);
    expect(polled.some((url) => url.includes("/games"))).toBe(false);
  });
});
