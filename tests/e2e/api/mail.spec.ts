import { expect, test } from "@playwright/test";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import { SMTP_PORT } from "../../../playwright.config";
import { admin, client, createEvent, distinctPhoto, joinAndUpload } from "../helpers";

// A real SMTP server the app talks to: what's asserted is what a mailbox would receive.
const inbox: ParsedMail[] = [];
let sink: SMTPServer;

test.beforeAll(async () => {
  sink = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS", "AUTH"],
    onData(stream, _session, done) {
      simpleParser(stream).then((mail) => {
        inbox.push(mail);
        done();
      }, done);
    },
  });
  await new Promise<void>((resolve) => sink.listen(SMTP_PORT, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise<void>((resolve) => sink.close(resolve)));

/**
 * The first mail to `to` received from `from` on (an index in the inbox): a
 * test that marks the inbox before acting never picks up the mail of an
 * earlier attempt to the same address (Playwright retries on CI).
 */
async function waitForMail(to: string, subject?: RegExp, from = 0): Promise<ParsedMail> {
  const recipient = (m: ParsedMail) => [m.to].flat().some((a) => a?.text.includes(to));
  for (let i = 0; i < 50; i++) {
    const found = inbox.slice(from).find((m) => recipient(m) && (!subject || subject.test(m.subject ?? "")));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no mail to ${to}`);
}

test.describe("email and gallery links", () => {
  test("the test email reaches the admin address", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const res = await host.post("/api/admin/mail/test", { data: {} });
    expect(await res.json()).toEqual({ ok: true, to: "host@example.test" });
    const mail = await waitForMail("host@example.test", /test email/);
    expect(mail.from?.text).toContain("photos@example.test");
    expect(mail.text).toContain("Your email settings work.");
  });

  test("the SMTP password can't be read back and the env settings win", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const state = await (await host.get("/api/admin/mail")).json();
    expect(state.smtp).toMatchObject({ source: "env", host: "127.0.0.1", port: SMTP_PORT });
    expect(JSON.stringify(state)).not.toMatch(/"password"/);
  });

  test("guests opt in, and at the end get the album link and its password", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { collectGuestEmails: true, emailGuestsGallery: true, galleryLinkDays: 7 });
    const guest = await client(baseURL!);
    await joinAndUpload(guest, event.slug, 2);

    expect((await guest.post(`/api/e/${event.slug}/contact`, { data: { email: "not-an-email" } })).status()).toBe(400);
    expect((await guest.post(`/api/e/${event.slug}/contact`, { data: { email: "Lea@Example.test" } })).status()).toBe(200);

    const ended = await host.post(`/api/admin/events/${event.id}/end`);
    expect((await ended.json()).result).toMatchObject({ summaryQueued: true, galleryRecipients: 1 });
    expect((await host.post(`/api/admin/events/${event.id}/end`)).status()).toBe(400);

    const summary = await waitForMail("host@example.test", new RegExp(`${event.name}: the event is over`));
    expect(summary.text).toContain("Photos: 2");

    const mail = await waitForMail("lea@example.test");
    const url = mail.text!.match(/https?:\/\/\S+\/g\/[A-Za-z0-9_-]+/)![0];
    const password = mail.text!.match(/Password: (\S+)/)![1];
    const token = url.split("/g/")[1];

    // The guest's own cookie gives no access to the album: only the link and its password do.
    const stranger = await client(baseURL!);
    expect((await stranger.get(`/api/g/${token}/photos`)).status()).toBe(403);
    expect((await stranger.post(`/api/g/${token}/unlock`, { data: { password: "wrong-password" } })).status()).toBe(401);
    expect((await stranger.post(`/api/g/${token}/unlock`, { data: { password } })).status()).toBe(200);
    const { photos } = await (await stranger.get(`/api/g/${token}/photos`)).json();
    expect(photos).toHaveLength(2);
    expect((await stranger.get(`/api/media/${photos[0].id}?v=original`)).status()).toBe(200);
    expect((await stranger.get(`/api/g/${token}/archive`)).headers()["content-type"]).toBe("application/zip");
  });

  test("a link without downloads shows photos but not the originals, and revoking it closes it", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await joinAndUpload(await client(baseURL!), event.slug, 1);

    expect((await host.post(`/api/admin/events/${event.id}/shares`, { data: { password: "short" } })).status()).toBe(400);
    const created = await host.post(`/api/admin/events/${event.id}/shares`, { data: { allowDownload: false, label: "Family" } });
    expect(created.status()).toBe(201);
    const { share, password } = await created.json();
    expect(password).toMatch(/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/);
    expect(share).not.toHaveProperty("passwordHash");

    const visitor = await client(baseURL!);
    await visitor.post(`/api/g/${share.token}/unlock`, { data: { password } });
    const { photos } = await (await visitor.get(`/api/g/${share.token}/photos`)).json();
    expect((await visitor.get(`/api/media/${photos[0].id}?v=display`)).status()).toBe(200);
    expect((await visitor.get(`/api/media/${photos[0].id}?v=original`)).status()).toBe(404);
    expect((await visitor.get(`/api/g/${share.token}/archive`)).status()).toBe(403);
    // A gallery link never lets anyone upload.
    expect((await visitor.post(`/api/e/${event.slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") } } })).status()).not.toBe(201);

    expect((await host.delete(`/api/admin/events/${event.id}/shares/${share.id}`)).status()).toBe(200);
    expect((await visitor.get(`/api/g/${share.token}/photos`)).status()).toBe(404);
  });

  test("guests can't leave an address when the hosts didn't ask for it", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    expect((await guest.post(`/api/e/${event.slug}/contact`, { data: { email: "a@b.test" } })).status()).toBe(403);
  });
});

test.describe("favorites", () => {
  test("are the hosts' picks: a best-of ZIP and links limited to them", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    const ids = await joinAndUpload(guest, event.slug, 3);

    expect((await (await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "favorite", ids: ids.slice(0, 2) } })).json()).changed).toBe(2);
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "unfavorite", ids: [ids[1]] } });
    const favorites = (await (await host.get(`/api/admin/events/${event.id}/photos?favorites=1`)).json()).photos;
    expect(favorites.map((p: { id: string }) => p.id)).toEqual([ids[0]]);
    expect(favorites[0].favorite).toBe(true);

    // Guests never learn which of their photos the hosts picked.
    const own = (await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos;
    expect(own.every((p: object) => !("favorite" in p))).toBe(true);

    const zip = await host.get(`/api/admin/events/${event.id}/archive?favorites=1`);
    expect(zip.headers()["content-disposition"]).toContain("-favorites.zip");

    const { share, password } = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: { favoritesOnly: true } })).json();
    expect(share.favoritesOnly).toBe(true);
    const visitor = await client(baseURL!);
    await visitor.post(`/api/g/${share.token}/unlock`, { data: { password } });
    const shown = (await (await visitor.get(`/api/g/${share.token}/photos`)).json()).photos;
    expect(shown.map((p: { id: string }) => p.id)).toEqual([ids[0]]);
    expect((await visitor.get(`/api/media/${ids[2]}?v=thumb`)).status()).toBe(404);
    expect((await visitor.get(`/api/media/${ids[0]}?v=original`)).status()).toBe(200);
  });
});

test.describe("invitations by email", () => {
  test("an invitation arrives by email with its single-use link", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const res = await (await host.post("/api/admin/invitations", { data: { email: "new.host@example.test", role: "owner" } })).json();
    expect(res.emailed).toBe(true);
    const mail = await waitForMail("new.host@example.test", /invites you/);
    expect(mail.text).toContain(res.url);
    expect(mail.text).toContain("You'll manage every event, as an owner.");
  });
});

test.describe("souvenir album", () => {
  test("hosts publish it: one thank-you per address, a link to the selection only, a way to delete the address", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { collectGuestEmails: true, sharedAlbum: "during" });
    const guest = await client(baseURL!);
    const ids = await joinAndUpload(guest, event.slug, 3, distinctPhoto);
    await guest.post(`/api/e/${event.slug}/contact`, { data: { email: "souvenir.lea@example.test" } });
    // The same person on a second phone.
    const second = await client(baseURL!);
    await second.post(`/api/e/${event.slug}/join`);
    await second.post(`/api/e/${event.slug}/contact`, { data: { email: "Souvenir.Lea@example.test" } });

    // A guest can't reach the admin routes.
    expect((await guest.post(`/api/admin/events/${event.id}/souvenir/publish`, { data: {} })).status()).toBe(401);
    const made = await (await host.post(`/api/admin/events/${event.id}/souvenir`)).json();
    expect(made.souvenir.photos).toHaveLength(3);
    expect(made.souvenir.publishedAt).toBeNull();
    expect(JSON.stringify(made)).not.toContain("souvenir.lea");
    expect((await host.delete(`/api/admin/events/${event.id}/souvenir/photos/${ids[2]}`)).status()).toBe(200);
    expect((await host.patch(`/api/admin/events/${event.id}/souvenir`, { data: { message: "Thank you for coming!" } })).status()).toBe(200);
    expect((await host.patch(`/api/admin/events/${event.id}/souvenir`, { data: { size: 2 } })).status()).toBe(400);

    const mark = inbox.length;
    const published = await host.post(`/api/admin/events/${event.id}/souvenir/publish`, { data: { includePassword: true } });
    expect(published.status()).toBe(200);
    const body = await published.json();
    expect(body).toMatchObject({ publishedNow: true, queued: 1 });
    const link = body.souvenir.link;
    expect(link.password).toBeTruthy();

    const mail = await waitForMail("souvenir.lea@example.test", /souvenir album/, mark);
    expect(mail.text).toContain("Thank you for coming!");
    const token = mail.text!.match(/https?:\/\/\S+\/g\/([a-z0-9]+)/)![1];
    expect(token).toBe(link.token);
    expect(mail.text).toContain(link.password);

    // A second publish writes to nobody.
    expect((await (await host.post(`/api/admin/events/${event.id}/souvenir/publish`, { data: {} })).json()).queued).toBe(0);

    const visitor = await client(baseURL!);
    expect((await visitor.get(`/api/g/${token}/photos`)).status()).toBe(403);
    expect((await visitor.post(`/api/g/${token}/unlock`, { data: { password: "wrong-password" } })).status()).toBe(401);
    expect((await visitor.post(`/api/g/${token}/unlock`, { data: { password: link.password } })).status()).toBe(200);
    const shown = (await (await visitor.get(`/api/g/${token}/photos`)).json()).photos;
    expect(shown.map((p: { id: string }) => p.id).sort()).toEqual(ids.slice(0, 2).sort());
    expect(JSON.stringify(shown)).not.toContain("@example.test");
    // The removed photo stays out, even asked by its id; the guestbook isn't behind this link.
    expect((await visitor.get(`/api/media/${ids[2]}?v=thumb`)).status()).toBe(404);
    expect((await visitor.get(`/api/media/${ids[0]}?v=original`)).status()).toBe(200);
    expect((await visitor.get(`/api/g/${token}/messages`)).status()).not.toBe(200);
    const zip = await visitor.get(`/api/g/${token}/archive`);
    expect(zip.headers()["content-type"]).toBe("application/zip");
    expect(zip.headers()["content-disposition"]).toContain("souvenir");

    // Delete my address: the page asks first, the POST deletes, another origin can't.
    const unsubscribe = mail.text!.match(/https?:\/\/\S+\/unsubscribe\/(\S+)/)![1];
    const page = await visitor.get(`/unsubscribe/${unsubscribe}`);
    expect(page.status()).toBe(200);
    expect(await page.text()).toContain("Delete my email address");
    expect((await visitor.get(`/unsubscribe/${unsubscribe.slice(0, -2)}xx`)).status()).toBe(404);
    expect((await visitor.post(`/api/unsubscribe/${unsubscribe}`, { headers: { Origin: "https://evil.example" } })).status()).toBe(403);
    // The plain form refused gets the page back, saying it didn't work, never raw JSON; nothing deleted.
    const refused = await visitor.post(`/api/unsubscribe/${unsubscribe}`, { form: {}, headers: { Origin: "null" }, maxRedirects: 0 });
    expect(refused.status()).toBe(303);
    expect(refused.headers().location).toBe(`/unsubscribe/${unsubscribe}?refused=1`);
    expect(await (await visitor.get(refused.headers().location)).text()).toContain("nothing was deleted");
    expect((await (await host.get(`/api/admin/events/${event.id}/souvenir`)).json()).souvenir.delivery.contacts).toBe(1);
    // The page's plain form, as without JavaScript: a redirect back to the page, which says it's done.
    expect(await page.text()).toContain(`action="/api/unsubscribe/${unsubscribe}"`);
    const posted = await visitor.post(`/api/unsubscribe/${unsubscribe}`, { form: {}, maxRedirects: 0 });
    expect(posted.status()).toBe(303);
    expect(posted.headers().location).toBe(`/unsubscribe/${unsubscribe}`);
    expect(await (await visitor.get(`/unsubscribe/${unsubscribe}`)).text()).toContain("your address is deleted");
    expect((await (await host.get(`/api/admin/events/${event.id}/souvenir`)).json()).souvenir.delivery.contacts).toBe(0);
    // The script's way answers JSON, the same once the address is gone.
    expect(await (await visitor.post(`/api/unsubscribe/${unsubscribe}`)).json()).toEqual({ ok: true });
    // The owners' list of recent emails never shows it.
    expect(JSON.stringify(await (await host.get("/api/admin/mail")).json())).not.toContain("souvenir.lea");

    // Revoked, the link closes; publishing again makes a new one.
    expect((await host.delete(`/api/admin/events/${event.id}/shares/${link.id}`)).status()).toBe(200);
    expect((await visitor.get(`/api/g/${token}/photos`)).status()).toBe(404);
    const again = await (await host.post(`/api/admin/events/${event.id}/souvenir/publish`, { data: {} })).json();
    expect(again.souvenir.link.token).not.toBe(token);
  });

  test("publishing an album with no visible photo is refused", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const res = await host.post(`/api/admin/events/${event.id}/souvenir/publish`, { data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).details).toMatchObject({ souvenir: "empty" });
  });
});
