import { expect, test } from "@playwright/test";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

test.describe("live games", () => {
  test("are all off on a new event, and guests get nothing from them", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const state = await (await host.get(`/api/admin/events/${event.id}/games`)).json();
    expect(state.settings).toMatchObject({ leaderboard: false, leaderboardGuests: false, bingo: false, vote: false });
    expect(state).toMatchObject({ leaderboard: null, bingos: null, vote: null });

    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    expect((await guest.get(`/api/e/${event.slug}/games`)).status()).toBe(403);
    const photo = (await joinAndUpload(host, event.slug))[0];
    expect((await guest.post(`/api/e/${event.slug}/games/vote`, { data: { photoId: photo } })).status()).toBe(403);
    // The hosts can't start a vote while the game is off either.
    expect((await host.post(`/api/admin/events/${event.id}/games/vote`, { data: { source: "favorites" } })).status()).toBe(403);
  });

  test("a whole photo-of-the-night vote: started by the hosts, one ballot per guest, the winner shown to everyone", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    expect((await host.patch(`/api/admin/events/${event.id}/games`, { data: { vote: true } })).ok()).toBe(true);

    // Three guests' photos; guests normally see only their own.
    const authors = [await client(baseURL!), await client(baseURL!), await client(baseURL!)];
    const ids = [(await joinAndUpload(authors[0], event.slug))[0], (await joinAndUpload(authors[1], event.slug))[0], (await joinAndUpload(authors[2], event.slug))[0]];
    const voter = await client(baseURL!);
    await voter.post(`/api/e/${event.slug}/join`);
    expect((await voter.get(`/api/media/${ids[0]}?v=thumb`)).status()).toBe(404);

    const started = await host.post(`/api/admin/events/${event.id}/games/vote`, { data: { source: "manual", photoIds: [ids[0], ids[1]] } });
    expect(started.status()).toBe(201);
    expect((await started.json()).vote).toMatchObject({ status: "open", total: 0 });
    // One at a time.
    expect((await host.post(`/api/admin/events/${event.id}/games/vote`, { data: { source: "manual", photoIds: [ids[0], ids[2]] } })).status()).toBe(400);

    // Guests see the vote's photos (stills only), not the others', and no results.
    const seen = await (await voter.get(`/api/e/${event.slug}/games`)).json();
    expect(seen.vote).toMatchObject({ status: "open", candidates: [ids[0], ids[1]], voted: false });
    expect(JSON.stringify(seen)).not.toContain('"votes"');
    expect((await voter.get(`/api/media/${ids[0]}?v=thumb`)).status()).toBe(200);
    expect((await voter.get(`/api/media/${ids[0]}?v=original`)).status()).toBe(404);
    expect((await voter.get(`/api/media/${ids[2]}?v=thumb`)).status()).toBe(404);

    expect((await voter.post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[1] } })).status()).toBe(200);
    const again = await voter.post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[0] } });
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toBe("already_voted");
    expect((await voter.post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[2] } })).status()).toBe(404);
    expect((await authors[0].post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[1] } })).status()).toBe(200);
    expect((await authors[1].post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[0] } })).status()).toBe(200);
    // Another site can't vote with a guest's cookie.
    const forged = await authors[2].post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[0] }, headers: { Origin: "https://evil.example" } });
    expect(forged.status()).toBe(403);

    const live = await (await host.get(`/api/admin/events/${event.id}/games`)).json();
    expect(live.vote).toMatchObject({ status: "open", total: 3 });
    expect(live.vote.candidates.map((c: { photoId: string; votes: number }) => [c.photoId, c.votes])).toEqual([
      [ids[0], 1],
      [ids[1], 2],
    ]);

    const closed = await host.patch(`/api/admin/events/${event.id}/games/vote`, { data: { status: "closed" } });
    expect((await closed.json()).vote).toMatchObject({ status: "closed", winner: ids[1] });
    expect((await authors[2].post(`/api/e/${event.slug}/games/vote`, { data: { photoId: ids[0] } })).status()).toBe(409);

    // Everyone sees the winner, and only the winner, from then on.
    expect((await (await voter.get(`/api/e/${event.slug}/games`)).json()).vote).toMatchObject({ status: "closed", winner: ids[1] });
    expect((await voter.get(`/api/media/${ids[1]}?v=display`)).status()).toBe(200);
    expect((await voter.get(`/api/media/${ids[0]}?v=thumb`)).status()).toBe(404);

    // A reset forgets it all.
    expect((await host.post(`/api/admin/events/${event.id}/games/reset`, { data: { game: "vote" } })).ok()).toBe(true);
    expect((await (await voter.get(`/api/e/${event.slug}/games`)).json()).vote).toBeNull();
    expect((await voter.get(`/api/media/${ids[1]}?v=display`)).status()).toBe(404);
  });

  test("the games routes are the hosts' and the event's guests' only", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await host.patch(`/api/admin/events/${event.id}/games`, { data: { vote: true, bingo: true } });
    const stranger = await client(baseURL!);
    expect((await stranger.get(`/api/admin/events/${event.id}/games`)).status()).toBe(401);
    expect((await stranger.post(`/api/admin/events/${event.id}/games/reset`, { data: { game: "vote" } })).status()).toBe(401);
    // Never joined: nothing.
    expect((await stranger.get(`/api/e/${event.slug}/games`)).status()).toBe(403);
    expect((await host.patch(`/api/admin/events/${event.id}/games`, { data: { bingoSize: 7 } })).status()).toBe(400);
    expect((await host.post(`/api/admin/events/${event.id}/games/reset`, { data: { game: "everything" } })).status()).toBe(400);
  });
});
