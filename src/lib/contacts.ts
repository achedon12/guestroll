import "server-only";
export { parseEmail } from "@/lib/email";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { sessionSecret } from "@/lib/auth/secret";
import type { Locale } from "@/lib/constants";
import { getDb } from "@/lib/db/client";
import { guestContacts, outbox, type GuestContactRow } from "@/lib/db/schema";
import { newId } from "@/lib/security/ids";

/**
 * A guest's address for the event, the only one they have there. A changed
 * address is a new contact (a new id): the delete link sent to the old one
 * must not reach the new one, and the emails still waiting for the old one
 * are dropped with it.
 */
export function saveGuestContact(eventId: string, guestId: string, email: string, locale: Locale): void {
  const db = getDb();
  const previous = getGuestContact(eventId, guestId);
  if (previous?.email === email) {
    db.update(guestContacts).set({ locale }).where(eq(guestContacts.id, previous.id)).run();
    return;
  }
  db.transaction((tx) => {
    if (previous) tx.delete(guestContacts).where(eq(guestContacts.id, previous.id)).run();
    tx.insert(guestContacts).values({ id: newId(), eventId, guestId, email, locale }).run();
  });
  if (previous) forgetMailsTo(eventId, previous.email);
}

/** The emails guests get, and only those: the hosts' own mails about the event stay. */
const GUEST_MAIL_KINDS = ["gallery", "souvenir"];

/**
 * The souvenir email's dedupe key: the event and a keyed hash of the address,
 * never the address itself, so the key can outlive it (see forgetMailsTo).
 */
export function souvenirMailKey(eventId: string, email: string): string {
  return `souvenir:${eventId}:${createHmac("sha256", sessionSecret()).update(`guest-email:${email}`).digest("base64url").slice(0, 32)}`;
}

/**
 * Once an address is gone, the guests' emails to it for that event go too:
 * one still waiting is never sent. A souvenir email already sent only loses
 * the address and its content: its key (no address in it) stays, so the same
 * address left again later doesn't get the thank-you a second time.
 */
function forgetMailsTo(eventId: string, email: string): void {
  const db = getDb();
  const left = db.select({ id: guestContacts.id }).from(guestContacts).where(and(eq(guestContacts.eventId, eventId), eq(guestContacts.email, email))).get();
  if (left) return;
  const toThem = and(eq(outbox.eventId, eventId), eq(outbox.to, email), inArray(outbox.kind, GUEST_MAIL_KINDS));
  db.transaction((tx) => {
    tx.update(outbox)
      .set({ to: "", subject: "", html: "", text: "" })
      .where(and(toThem, eq(outbox.kind, "souvenir"), eq(outbox.status, "sent")))
      .run();
    tx.delete(outbox).where(toThem).run();
  });
}

export function deleteGuestContact(eventId: string, guestId: string): void {
  const removed = getDb().delete(guestContacts).where(and(eq(guestContacts.eventId, eventId), eq(guestContacts.guestId, guestId))).returning().get();
  if (removed) forgetMailsTo(eventId, removed.email);
}

export function getGuestContact(eventId: string, guestId: string): GuestContactRow | undefined {
  return getDb().select().from(guestContacts).where(and(eq(guestContacts.eventId, eventId), eq(guestContacts.guestId, guestId))).get();
}

export function listGuestContacts(eventId: string): GuestContactRow[] {
  return getDb().select().from(guestContacts).where(eq(guestContacts.eventId, eventId)).all();
}

/**
 * The "delete my email" link of a guest's email: the contact's id and its
 * HMAC under the instance secret. Nothing to store, nothing to guess: without
 * the secret, no other contact's link can be made from one.
 */
export function contactToken(contactId: string): string {
  return `${contactId}.${tokenMac(contactId)}`;
}

function tokenMac(contactId: string): string {
  return createHmac("sha256", sessionSecret()).update(`guest-contact:${contactId}`).digest("base64url").slice(0, 32);
}

const TOKEN = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/;

/** The contact id a link stands for, or null for a token that wasn't made here. The contact may be gone already. */
export function readContactToken(token: string): string | null {
  const match = TOKEN.exec(token);
  if (!match) return null;
  const expected = Buffer.from(tokenMac(match[1]));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && timingSafeEqual(expected, given) ? match[1] : null;
}

export function getContactById(id: string): GuestContactRow | undefined {
  return getDb().select().from(guestContacts).where(eq(guestContacts.id, id)).get();
}

/** Deletes the address everywhere it was left for that event (the same person may have used two phones). */
export function forgetContact(contact: Pick<GuestContactRow, "eventId" | "email">): number {
  const changes = getDb()
    .delete(guestContacts)
    .where(and(eq(guestContacts.eventId, contact.eventId), eq(guestContacts.email, contact.email)))
    .run().changes;
  forgetMailsTo(contact.eventId, contact.email);
  return changes;
}

/** One mail per address, even when the same person used two phones. */
export function uniqueRecipients(contacts: GuestContactRow[]): GuestContactRow[] {
  const seen = new Set<string>();
  return contacts.filter((c) => (seen.has(c.email) ? false : (seen.add(c.email), true)));
}
