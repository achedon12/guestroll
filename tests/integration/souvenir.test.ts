import type { AddressInfo } from "node:net";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

// A real SMTP server: what is asserted is what a mailbox receives.
const inbox: ParsedMail[] = [];
let sink: SMTPServer;
let smtpPort = 0;

beforeAll(async () => {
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
  await new Promise<void>((resolve) => sink.listen(0, "127.0.0.1", resolve));
  smtpPort = (sink.server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((resolve) => sink.close(resolve)));

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
  inbox.length = 0;
});

const BASE = "https://photos.example.test";
const withSmtp = () => ({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtpPort), SMTP_FROM: "photos@example.test", PUBLIC_URL: BASE });

async function setup(extra: Record<string, string> = withSmtp(), over: Record<string, unknown> = {}) {
  env = await freshEnv({ ADMIN_EMAIL: "", ...extra });
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const souvenir = await import("@/lib/souvenir");
  const contacts = await import("@/lib/contacts");
  const outbox = await import("@/lib/mail/outbox");
  const reactions = await import("@/lib/reactions");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const created = events.createEvent({ name: "Léa & Nora", collectGuestEmails: true, sharedAlbum: "during", ...over });
  let clock = 1_760_000_000_000;
  const add = (guestId: string, set: Partial<typeof schema.photos.$inferInsert> = {}) => {
    const row = photos.insertPhoto({ id: crypto.randomUUID(), eventId: created.id, guestId, guestName: guestId, width: 1, height: 1, bytes: 1, status: "visible" });
    getDb()
      .update(schema.photos)
      .set({ createdAt: (clock += 60_000), ...set })
      .where(eq(schema.photos.id, row.id))
      .run();
    return row.id;
  };
  const event = () => events.getEventById(created.id)!;
  const ids = () => souvenir.souvenirSelection(created.id).map((r) => r.photo.id);
  // The outbox's own rows: the admin's list (outboxSummary) masks guests' addresses.
  const sentTo = () => getDb().select({ to: schema.outbox.to }).from(schema.outbox).all().map((r) => r.to);
  return { events, photos, souvenir, contacts, outbox, reactions, getDb, schema, eq, add, event, ids, sentTo };
}

const publishInput = { password: null, includePassword: true, allowDownload: true, expiresInDays: 30, sendEmails: true, resendNewLink: false };

describe("souvenir album", () => {
  it("is made when the event ends, from the favorites and hearts, and stays unpublished", async () => {
    const { add, event, ids, reactions, sentTo } = await setup();
    const fav = add("alice", { favorite: true });
    const loved = add("bob");
    const plain = Array.from({ length: 12 }, (_, i) => add(`g${i}`));
    const hidden = add("carol", { status: "hidden", favorite: true });
    const pending = add("dave", { status: "pending", favorite: true });
    for (const g of ["x", "y", "z"]) reactions.setReaction({ id: loved, eventId: event().id }, g, true);
    (await import("@/lib/contacts")).saveGuestContact(event().id, "g1", "lea@x.test", "fr");

    const { endEvent } = await import("@/lib/mail/automation");
    const result = endEvent(event(), Date.UTC(2026, 9, 18))!;
    expect(result.souvenir).toEqual({ photos: 14, published: false });
    expect(event().souvenirGeneratedAt).toBe(Date.UTC(2026, 9, 18));
    expect(event().souvenirPublishedAt).toBeNull();
    expect(ids()).toEqual(expect.arrayContaining([fav, loved, ...plain]));
    expect(ids()).not.toContain(hidden);
    expect(ids()).not.toContain(pending);
    // Nothing reaches a guest before the hosts publish.
    expect(sentTo().filter((to) => to === "lea@x.test")).toEqual([]);
  });

  it("keeps the hosts' pins, additions, moves and removals when it is made again", async () => {
    const { add, event, ids, souvenir } = await setup();
    const all = Array.from({ length: 30 }, (_, i) => add(`g${i % 10}`));
    souvenir.updateSouvenirSettings(event().id, { size: 10 });
    expect(souvenir.generateSouvenir(event())).toBe(10);
    const first = ids();
    const outside = all.find((id) => !first.includes(id))!;

    expect(souvenir.addToSouvenir(event().id, [outside, "not-a-photo"])).toBe(1);
    expect(ids().at(-1)).toBe(outside);
    expect(souvenir.removeFromSouvenir(event().id, first[0])).toBe(true);
    expect(souvenir.moveSouvenirPhoto(event().id, first[5], 0)).toBe(true);
    expect(souvenir.pinSouvenirPhoto(event().id, first[3], true)).toBe(true);
    const pinnedAt = ids().indexOf(first[3]);

    souvenir.generateSouvenir(event());
    const again = ids();
    expect(again).toHaveLength(10);
    expect(again[0]).toBe(first[5]);
    expect(again.indexOf(first[3])).toBe(pinnedAt);
    expect(again).toContain(outside);
    expect(again).not.toContain(first[0]);
    // The removed photo can come back when the hosts add it.
    souvenir.addToSouvenir(event().id, [first[0]]);
    expect(ids()).toContain(first[0]);
  });

  it("emails each address once, in the guest's language, with a working link and a way to delete the address", async () => {
    const { add, event, souvenir, contacts, outbox, getDb, schema, eq } = await setup();
    for (let i = 0; i < 5; i++) add(`g${i}`);
    getDb().update(schema.events).set({ souvenirMessage: "Merci d'être venus !" }).where(eq(schema.events.id, event().id)).run();
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    // Same person on a second phone: one email.
    contacts.saveGuestContact(event().id, "g2", "lea@x.test", "fr");
    contacts.saveGuestContact(event().id, "g3", "nora@x.test", "de");

    const result = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (result === "empty") throw new Error("empty");
    expect(result).toMatchObject({ publishedNow: true, queued: 2, photos: 5 });
    expect(result.share).toMatchObject({ souvenir: true, allowDownload: true });
    expect(await outbox.processOutbox()).toEqual({ sent: 2, failed: 0 });
    expect(inbox).toHaveLength(2);

    const lea = inbox.find((m) => [m.to].flat()[0]?.text === "lea@x.test")!;
    expect(lea.subject).toContain("Léa & Nora");
    expect(lea.text).toContain(`${BASE}/g/${result.share.token}`);
    expect(lea.text).toContain("Merci d'être venus !");
    expect(lea.text).toContain(result.password!);
    const unsubscribe = lea.text!.match(/https:\/\/photos\.example\.test\/unsubscribe\/(\S+)/)![1];
    expect(contacts.readContactToken(unsubscribe)).toBeTruthy();
    expect(lea.html).toContain(`${BASE}/g/${result.share.token}`);
    const nora = inbox.find((m) => [m.to].flat()[0]?.text === "nora@x.test")!;
    expect(nora.subject).not.toBe(lea.subject);

    // Publishing again sends nothing to whoever has it; only to a newcomer.
    const again = souvenir.publishSouvenir(event(), publishInput, BASE);
    expect(again).toMatchObject({ publishedNow: false, queued: 0 });
    contacts.saveGuestContact(event().id, "g4", "mia@x.test", "en");
    expect(souvenir.publishSouvenir(event(), publishInput, BASE)).toMatchObject({ queued: 1, share: { id: result.share.id } });
    await outbox.processOutbox();
    expect(inbox.map((m) => [m.to].flat()[0]?.text).sort()).toEqual(["lea@x.test", "mia@x.test", "nora@x.test"]);
    expect(souvenir.souvenirDelivery(event().id)).toMatchObject({ contacts: 3, waiting: 0, sent: 3, pending: 0, failed: 0 });
  });

  it("publishes without an email server: the emails wait and the link works", async () => {
    const { add, event, souvenir, contacts, outbox } = await setup({ PUBLIC_URL: BASE });
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    const result = souvenir.publishSouvenir(event(), { ...publishInput, password: "my-own-password" }, BASE);
    if (result === "empty") throw new Error("empty");
    expect(result).toMatchObject({ queued: 1, password: "my-own-password" });
    const shares = await import("@/lib/shares");
    expect(await shares.checkSharePassword(result.share, "my-own-password")).toBe(true);
    const { souvenirState } = await import("@/lib/souvenir/page");
    const state = souvenirState(event(), { admin: { all: true } });
    expect(state).toMatchObject({ mailConfigured: false, link: { password: "my-own-password" }, delivery: { pending: 1, waiting: 0 } });
    // The admin state never carries an address.
    expect(JSON.stringify(state)).not.toContain("lea@x.test");
    expect(outbox.outboxSummary().pending).toBe(1);
  });

  it("refuses to publish an album with nothing to show", async () => {
    const { add, event, souvenir } = await setup();
    add("g1", { status: "hidden" });
    expect(souvenir.publishSouvenir(event(), publishInput, BASE)).toBe("empty");
    expect(event().souvenirPublishedAt).toBeNull();
  });

  it("forgets an address from the unsubscribe link, with the emails still waiting for it", async () => {
    const { add, event, souvenir, contacts, outbox, sentTo } = await setup({ PUBLIC_URL: BASE });
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    contacts.saveGuestContact(event().id, "g2", "lea@x.test", "fr");
    contacts.saveGuestContact(event().id, "g3", "nora@x.test", "en");
    souvenir.publishSouvenir(event(), publishInput, BASE);
    expect(outbox.outboxSummary().pending).toBe(2);

    const contact = contacts.getGuestContact(event().id, "g1")!;
    const token = contacts.contactToken(contact.id);
    expect(contacts.readContactToken(token)).toBe(contact.id);
    expect(contacts.readContactToken(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).toBeNull();
    expect(contacts.readContactToken(`${crypto.randomUUID()}.${token.split(".")[1]}`)).toBeNull();
    expect(contacts.readContactToken("../etc")).toBeNull();

    expect(contacts.forgetContact(contact)).toBe(2);
    expect(contacts.listGuestContacts(event().id).map((c) => c.email)).toEqual(["nora@x.test"]);
    expect(sentTo()).toEqual(["nora@x.test"]);
    // Gone for good: a second click changes nothing, and publishing again doesn't write to it.
    expect(contacts.forgetContact(contact)).toBe(0);
    expect(souvenir.publishSouvenir(event(), publishInput, BASE)).toMatchObject({ queued: 0 });
  });

  it("never writes twice to an address deleted after the email and left again, and keeps no trace of it", async () => {
    const { add, event, souvenir, contacts, outbox, getDb, schema } = await setup();
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    souvenir.publishSouvenir(event(), publishInput, BASE);
    expect(await outbox.processOutbox()).toEqual({ sent: 1, failed: 0 });

    contacts.forgetContact(contacts.getGuestContact(event().id, "g1")!);
    const rows = getDb().select().from(schema.outbox).all();
    expect(JSON.stringify(rows)).not.toContain("lea@x.test");
    expect(rows).toHaveLength(1);

    contacts.saveGuestContact(event().id, "g2", "lea@x.test", "fr");
    expect(souvenir.souvenirDelivery(event().id)).toMatchObject({ contacts: 1, waiting: 0, sent: 1 });
    expect(souvenir.publishSouvenir(event(), publishInput, BASE)).toMatchObject({ queued: 0 });
    await outbox.processOutbox();
    expect(inbox).toHaveLength(1);
  });

  it("treats a changed address as a new one: nothing waiting goes to the old, its delete link can't touch the new", async () => {
    const { add, event, souvenir, sentTo, contacts } = await setup({ PUBLIC_URL: BASE });
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "newbie@x.test", "fr");
    const old = contacts.getGuestContact(event().id, "g1")!;
    souvenir.publishSouvenir(event(), publishInput, BASE);
    expect(sentTo()).toEqual(["newbie@x.test"]);

    contacts.saveGuestContact(event().id, "g1", "newbie2@x.test", "fr");
    const now = contacts.getGuestContact(event().id, "g1")!;
    expect(now.id).not.toBe(old.id);
    expect(sentTo()).toEqual([]);
    // The old email's delete link points at a contact that no longer exists.
    expect(contacts.getContactById(contacts.readContactToken(contacts.contactToken(old.id))!)).toBeUndefined();
    expect(souvenir.publishSouvenir(event(), publishInput, BASE)).toMatchObject({ queued: 1 });
    expect(sentTo()).toEqual(["newbie2@x.test"]);

    // The same address again: the same contact, its language updated.
    contacts.saveGuestContact(event().id, "g1", "newbie2@x.test", "de");
    expect(contacts.getGuestContact(event().id, "g1")).toMatchObject({ id: now.id, locale: "de" });
  });

  it("goes out on its own at the end only when the hosts asked for it", async () => {
    const { add, event, souvenir, contacts, outbox, events, getDb, schema, eq, sentTo } = await setup(withSmtp(), { collectGuestEmails: false, galleryLinkDays: 7 });
    add("g1");
    add("g2");
    const updated = souvenir.updateSouvenirSettings(event().id, { autoSend: true, message: "À bientôt" })!;
    // Sending it needs addresses: guests may now leave theirs.
    expect(updated).toMatchObject({ souvenirAutoSend: true, collectGuestEmails: true });
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");

    const { endEvent } = await import("@/lib/mail/automation");
    // Now, not a fixed date: an email whose link has expired is never sent.
    const now = Date.now();
    expect(endEvent(event(), now)!.souvenir).toEqual({ photos: 2, published: true });
    expect(event().souvenirPublishedAt).toBe(now);
    const link = souvenir.activeSouvenirLink(event().id, now)!;
    expect(link.expiresAt).toBe(now + 7 * 86_400_000);
    await outbox.processOutbox();
    expect(inbox.map((m) => m.subject)).toHaveLength(1);
    expect(inbox[0].text).toContain("À bientôt");

    // The same without the option: made, not sent.
    const other = events.createEvent({ name: "Other", collectGuestEmails: true });
    const photos = await import("@/lib/photos");
    const p = photos.insertPhoto({ id: crypto.randomUUID(), eventId: other.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status: "visible" });
    contacts.saveGuestContact(other.id, "g", "nora@x.test", "en");
    expect(endEvent(events.getEventById(other.id)!, now)!.souvenir).toEqual({ photos: 1, published: false });
    expect(getDb().select().from(schema.events).where(eq(schema.events.id, other.id)).get()!.souvenirPublishedAt).toBeNull();
    expect(souvenir.isInSouvenir(other.id, p.id)).toBe(true);
    expect(sentTo().includes("nora@x.test")).toBe(false);
  });

  it("shows only its visible photos and visible captions behind its link, and stops with the link", async () => {
    const { add, event, souvenir, getDb, schema, eq } = await setup({ PUBLIC_URL: BASE });
    const a = add("g1", { caption: "First dance", captionStatus: "visible" });
    const b = add("g2", { caption: "Secret", captionStatus: "hidden" });
    const outside = add("g3");
    souvenir.updateSouvenirSettings(event().id, { size: 10 });
    souvenir.generateSouvenir(event());
    souvenir.removeFromSouvenir(event().id, outside);
    const result = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (result === "empty") throw new Error("empty");

    const { souvenirPhotoDtos } = await import("@/lib/souvenir/page");
    const dtos = souvenirPhotoDtos(event());
    expect(dtos.map((d) => d.id)).toEqual([a, b]);
    expect(dtos.find((d) => d.id === a)?.caption).toBe("First dance");
    expect(dtos.find((d) => d.id === b)?.caption ?? null).toBeNull();
    expect(JSON.stringify(dtos)).not.toContain("Secret");

    const policy = await import("@/lib/policy");
    const shares = await import("@/lib/shares");
    const grant = { shareId: result.share.id, eventId: event().id, allowDownload: result.share.allowDownload, favoritesOnly: false, souvenir: true };
    const viewer = { unlocked: [], shares: [grant] };
    const photo = (id: string) => ({ ...getDb().select().from(schema.photos).where(eq(schema.photos.id, id)).get()!, inSouvenir: souvenir.isInSouvenir(event().id, id) });
    expect(policy.canViewPhoto(event(), photo(a), viewer, "original")).toBe(true);
    expect(policy.canViewPhoto(event(), photo(outside), viewer, "thumb")).toBe(false);

    // Hidden after publishing: gone from the page at once.
    getDb().update(schema.photos).set({ status: "hidden" }).where(eq(schema.photos.id, b)).run();
    expect(souvenirPhotoDtos(event()).map((d) => d.id)).toEqual([a]);
    expect(policy.canViewPhoto(event(), photo(b), viewer, "thumb")).toBe(false);

    // Revoked: the link stops, and publishing again makes a new one.
    expect(shares.revokeShareLink(result.share.id, event().id)).toBe(true);
    expect(shares.isShareActive(shares.getShareById(result.share.id)!)).toBe(false);
    expect(souvenir.activeSouvenirLink(event().id)).toBeUndefined();
    const next = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (next === "empty") throw new Error("empty");
    expect(next.share.id).not.toBe(result.share.id);
    expect(next.publishedNow).toBe(false);
  });

  it("never holds more than the largest album, however many photos the hosts add", async () => {
    const { add, event, souvenir } = await setup();
    const { SOUVENIR_SIZE } = await import("@/lib/souvenir/select");
    const all = Array.from({ length: SOUVENIR_SIZE.max + 20 }, (_, i) => add(`g${i % 30}`));
    souvenir.updateSouvenirSettings(event().id, { size: SOUVENIR_SIZE.max });
    souvenir.generateSouvenir(event());
    expect(souvenir.souvenirSelection(event().id)).toHaveLength(SOUVENIR_SIZE.max);
    expect(souvenir.addToSouvenir(event().id, all)).toBe(0);
    souvenir.removeFromSouvenir(event().id, souvenir.souvenirSelection(event().id)[0].photo.id);
    expect(souvenir.addToSouvenir(event().id, all)).toBe(1);
    expect(souvenir.souvenirSelection(event().id)).toHaveLength(SOUVENIR_SIZE.max);
  });

  it("emails the new link to the guests who had the old one only when the hosts ask, once per link", async () => {
    const { add, event, souvenir, contacts, outbox } = await setup();
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    const first = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (first === "empty") throw new Error("empty");
    await outbox.processOutbox();
    const shares = await import("@/lib/shares");

    shares.revokeShareLink(first.share.id, event().id);
    // Without the option: a new link, nobody written to.
    const quiet = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (quiet === "empty") throw new Error("empty");
    expect(quiet.queued).toBe(0);

    shares.revokeShareLink(quiet.share.id, event().id);
    const again = souvenir.publishSouvenir(event(), { ...publishInput, resendNewLink: true }, BASE);
    if (again === "empty") throw new Error("empty");
    expect(again.queued).toBe(1);
    // The same link: never twice, option or not.
    expect(souvenir.publishSouvenir(event(), { ...publishInput, resendNewLink: true }, BASE)).toMatchObject({ queued: 0 });
    await outbox.processOutbox();
    expect(inbox).toHaveLength(2);
    expect(inbox[1].text).toContain(`/g/${again.share.token}`);
  });

  it("never sends an email still waiting with a revoked link: the next publish gives those guests the live one", async () => {
    const { add, event, souvenir, contacts, outbox, sentTo } = await setup();
    const shares = await import("@/lib/shares");
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    const first = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (first === "empty") throw new Error("empty");
    await outbox.processOutbox();
    // Two more guests whose emails are still queued when the hosts revoke the link.
    contacts.saveGuestContact(event().id, "g2", "nora@x.test", "de");
    contacts.saveGuestContact(event().id, "g3", "tom@x.test", "en");
    expect(souvenir.publishSouvenir(event(), publishInput, BASE)).toMatchObject({ queued: 2 });

    shares.revokeShareLink(first.share.id, event().id);
    expect(sentTo()).toEqual(["lea@x.test"]);
    expect(souvenir.souvenirDelivery(event().id)).toMatchObject({ waiting: 2, pending: 0, sent: 1 });
    await outbox.processOutbox();
    expect(inbox).toHaveLength(1);

    // Without the option: the two who never got it, with the new link; not the one who had the old.
    const second = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (second === "empty") throw new Error("empty");
    expect(second.queued).toBe(2);
    await outbox.processOutbox();
    expect(inbox.slice(1).map((m) => m.to && "text" in m.to && m.to.text).sort()).toEqual(["nora@x.test", "tom@x.test"]);
    for (const mail of inbox.slice(1)) {
      expect(mail.text).toContain(`/g/${second.share.token}`);
      expect(mail.text).not.toContain(first.share.token);
    }
    expect(souvenir.souvenirDelivery(event().id)).toMatchObject({ waiting: 0, sent: 3 });
  });

  it("with the option, the new link reaches both the guests who had the old one and those whose email was dropped", async () => {
    const { add, event, souvenir, contacts, outbox } = await setup();
    const shares = await import("@/lib/shares");
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    const first = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (first === "empty") throw new Error("empty");
    await outbox.processOutbox();
    contacts.saveGuestContact(event().id, "g2", "nora@x.test", "de");
    souvenir.publishSouvenir(event(), publishInput, BASE);

    shares.revokeShareLink(first.share.id, event().id);
    const second = souvenir.publishSouvenir(event(), { ...publishInput, resendNewLink: true }, BASE);
    if (second === "empty") throw new Error("empty");
    expect(second.queued).toBe(2);
    await outbox.processOutbox();
    expect(inbox).toHaveLength(3);
    expect(inbox.filter((m) => m.text?.includes(first.share.token))).toHaveLength(1);
    expect(inbox.slice(1).every((m) => m.text?.includes(`/g/${second.share.token}`))).toBe(true);
  });

  it("drops, at send time, an email whose link was revoked or expired while the sender was running", async () => {
    const { add, event, souvenir, contacts, outbox, getDb, schema, eq, sentTo } = await setup();
    const shares = await import("@/lib/shares");
    add("g1");
    for (const [i, email] of ["a@x.test", "b@x.test", "c@x.test"].entries()) contacts.saveGuestContact(event().id, `g${i}`, email, "en");
    const first = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (first === "empty") throw new Error("empty");

    // The hosts revoke the link while the scheduler is halfway through its batch.
    let calls = 0;
    const send = vi.fn(async () => {
      if (++calls === 1) shares.revokeShareLink(first.share.id, event().id);
    });
    expect(await outbox.processOutbox(send)).toEqual({ sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(sentTo()).toHaveLength(1);
    expect(souvenir.souvenirDelivery(event().id)).toMatchObject({ waiting: 2, pending: 0, sent: 1 });

    // A link that expires with emails still queued: nothing to revoke, the sender itself drops them.
    const second = souvenir.publishSouvenir(event(), publishInput, BASE);
    if (second === "empty") throw new Error("empty");
    expect(second.queued).toBe(2);
    getDb().update(schema.shareLinks).set({ expiresAt: Date.now() - 1 }).where(eq(schema.shareLinks.id, second.share.id)).run();
    const later = vi.fn().mockResolvedValue(undefined);
    expect(await outbox.processOutbox(later)).toEqual({ sent: 0, failed: 0 });
    expect(later).not.toHaveBeenCalled();
    expect(souvenir.souvenirDelivery(event().id)).toMatchObject({ waiting: 2, pending: 0 });
  });

  it("announces the publication to webhooks without any address", async () => {
    const { add, event, souvenir, contacts } = await setup({ PUBLIC_URL: BASE });
    const settings = await import("@/lib/webhooks/settings");
    const queue = await import("@/lib/webhooks/queue");
    settings.saveWebhook(null, { name: "A", type: "json", url: "https://a.test", kinds: ["souvenir_published"] });
    add("g1");
    contacts.saveGuestContact(event().id, "g1", "lea@x.test", "fr");
    const result = souvenir.publishSouvenir(event(), publishInput, BASE);
    souvenir.publishSouvenir(event(), publishInput, BASE);
    const send = vi.fn().mockResolvedValue(undefined);
    await queue.processWebhooks(send);
    expect(send).toHaveBeenCalledTimes(1);
    const body = send.mock.calls[0][0].body as string;
    expect(JSON.parse(body)).toMatchObject({ kind: "souvenir_published", event: { name: "Léa & Nora" }, data: { photos: 1, emailed: 1 } });
    expect(body).not.toContain("lea@x.test");
    expect(body).not.toContain("@x.test");
    if (result === "empty") throw new Error("empty");
    // Never the link nor its password: a webhook may post to a shared channel.
    expect(body).not.toContain(result.share.token);
    expect(body).not.toContain(result.password!);
  });
});
