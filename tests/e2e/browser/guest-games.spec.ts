import { expect, test, type APIRequestContext, type Page, type Response } from "@playwright/test";
import { admin, client, createEvent, distinctPhoto, joinAndUpload } from "../helpers";

// The narrowest phone the page is drawn for.
test.use({ viewport: { width: 360, height: 800 } });

const CHALLENGES = ["First dance", "A toast", "The cake", "Someone laughing", "Grandparents", "Shoes", "A selfie", "The DJ", "Sunset"];

async function gamesEvent(host: APIRequestContext, games: Record<string, unknown>) {
  const event = await createEvent(host, { challenges: CHALLENGES });
  expect((await host.patch(`/api/admin/events/${event.id}/games`, { data: games })).ok()).toBe(true);
  const ids = ((await (await host.get(`/api/admin/events/${event.id}`)).json()).event.challenges as { id: string; label: string }[]).reduce<Record<string, string>>(
    (map, c) => ({ ...map, [c.label]: c.id }),
    {},
  );
  return { ...event, challengeIds: ids };
}

async function signIn(page: Page, slug: string, name: string) {
  await page.goto(`/e/${slug}`);
  await page.getByRole("textbox", { name: "Your first name" }).fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** Sends a photo for this challenge from the page's own guest session, as the shutter would. */
async function send(page: Page, slug: string, challengeId: string) {
  const res = await page.request.post(`/api/e/${slug}/photos`, {
    headers: { Origin: new URL(page.url()).origin },
    multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await distinctPhoto() }, challenge: challengeId },
  });
  expect(res.status()).toBe(201);
}

test.describe("live games on the guest page", () => {
  test("a guest fills a line of their bingo grid and gets their bingo", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await gamesEvent(host, { bingo: true, bingoSize: 3 });
    await signIn(page, event.slug, "Camille");

    const grid = page.getByRole("list", { name: /^Your grid:/ });
    await expect(grid).toHaveAccessibleName("Your grid: 0 of 9 challenges done");
    await expect(grid.getByRole("listitem")).toHaveCount(9);
    // The guest's own order: the first row's three challenges.
    const firstRow = (await grid.getByRole("listitem").evaluateAll((cells) => cells.map((c) => c.getAttribute("aria-label")!.split(": ")[0]))).slice(0, 3);
    for (const label of firstRow) await send(page, event.slug, event.challengeIds[label]);

    await page.reload();
    await expect(page.getByRole("status").filter({ hasText: "Bingo! You filled a line." })).toBeVisible();
    await expect(grid).toHaveAccessibleName("Your grid: 3 of 9 challenges done");
    await expect(grid.getByRole("listitem").first()).toHaveAccessibleName(`${firstRow[0]}: done`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // The hosts see it, with the guest's name.
    const state = await (await host.get(`/api/admin/events/${event.id}/games`)).json();
    expect(state.bingos).toMatchObject([{ name: "Camille" }]);
  });

  test("moderation first: a photo waiting for approval doesn't fill the grid yet", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await gamesEvent(host, { bingo: true });
    await host.patch(`/api/admin/events/${event.id}`, { data: { moderation: "pre" } });
    await signIn(page, event.slug, "Lou");
    const grid = page.getByRole("list", { name: /^Your grid:/ });
    const first = (await grid.getByRole("listitem").first().getAttribute("aria-label"))!.split(": ")[0];
    await send(page, event.slug, event.challengeIds[first]);
    await page.reload();
    await expect(grid.getByRole("listitem").first()).toHaveAccessibleName(`${first}: waiting for the hosts`);
    await expect(grid).toHaveAccessibleName("Your grid: 0 of 9 challenges done");
  });

  test("a guest votes for the photo of the night, once, then sees the winner", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await gamesEvent(host, { vote: true });
    const ids = [(await joinAndUpload(await client(baseURL!), event.slug))[0], (await joinAndUpload(await client(baseURL!), event.slug))[0]];
    // Noé is at the party when the vote opens; a session made afterwards can't vote.
    await signIn(page, event.slug, "Noé");
    expect((await host.post(`/api/admin/events/${event.id}/games/vote`, { data: { source: "manual", photoIds: ids } })).status()).toBe(201);
    const late = await client(baseURL!);
    await late.post(`/api/e/${event.slug}/join`);
    const refused = await late.post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[0] } });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).error).toBe("vote_not_eligible");

    await page.reload();
    const vote = page.getByRole("region", { name: "Photo of the night" });
    const submit = vote.getByRole("button", { name: "Vote for this photo" });
    await expect(submit).toBeDisabled();
    const second = vote.getByRole("button", { name: "Photo 2" });
    const box = await second.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await second.click();
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await submit.click();
    await expect(vote.getByRole("status")).toContainText("Thanks, your vote is in!");
    await page.reload();
    await expect(vote.getByRole("status")).toContainText("Thanks, your vote is in!");
    await expect(vote.getByRole("button", { name: "Vote for this photo" })).toHaveCount(0);

    await host.patch(`/api/admin/events/${event.id}/games/vote`, { data: { status: "closed" } });
    await page.reload();
    await expect(page.getByRole("img", { name: "The photo of the night" })).toBeVisible();
    await expect(page.getByRole("img", { name: "The photo of the night" })).toHaveAttribute("src", new RegExp(ids[1]));
  });

  test("the leaderboard shows on the guests' page only when the hosts say so", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await gamesEvent(host, { leaderboard: true });
    await signIn(page, event.slug, "Inès");
    await send(page, event.slug, event.challengeIds["The cake"]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Challenge leaderboard" })).toHaveCount(0);

    await host.patch(`/api/admin/events/${event.id}/games`, { data: { leaderboardGuests: true } });
    await page.reload();
    const board = page.getByRole("region", { name: "Challenge leaderboard" });
    await expect(board.getByText("Your score: 1 challenge")).toBeVisible();
    await expect(board.getByRole("listitem").filter({ hasText: "Inès" })).toContainText("(you)");
  });

  test("a guest page without games doesn't load their code", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    const bodies: Promise<string>[] = [];
    const onResponse = (res: Response) => {
      if (res.request().resourceType() === "script") bodies.push(res.text().catch(() => ""));
    };
    page.on("response", onResponse);
    await page.goto(`/e/${event.slug}`);
    await page.waitForLoadState("networkidle");
    page.off("response", onResponse);
    const scripts = await Promise.all(bodies);
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.some((s) => s.includes("guestroll:bingo:"))).toBe(false);
  });
});
