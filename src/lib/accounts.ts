import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, asc, count, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { accountEvents, accounts, type AccountRole, type AccountRow } from "@/lib/db/schema";
import { newId, randomToken } from "@/lib/security/ids";

/** What the admin UI may know about an account: never the hash. */
export interface AccountDto {
  id: string;
  username: string;
  name: string;
  email: string | null;
  /** An address the account asked for itself, waiting for its confirmation link to be opened. */
  pendingEmail: string | null;
  role: AccountRole;
  eventIds: string[];
  twoFactor: boolean;
  /** False for an account created by single sign-on: no password of its own. */
  passwordLogin: boolean;
  lastLoginAt: number | null;
  createdAt: number;
}

export const hashPassword = (plain: string) => bcrypt.hashSync(plain, 12);

export function accountEventIds(accountId: string): string[] {
  return getDb().select({ id: accountEvents.eventId }).from(accountEvents).where(eq(accountEvents.accountId, accountId)).all().map((r) => r.id);
}

export function toAccountDto(account: AccountRow): AccountDto {
  return {
    id: account.id,
    username: account.username,
    name: account.name,
    email: account.email,
    // Expired: as if never asked.
    pendingEmail: account.pendingEmail && (account.emailTokenExpiresAt ?? 0) > Date.now() ? account.pendingEmail : null,
    role: account.role,
    eventIds: account.role === "owner" ? [] : accountEventIds(account.id),
    twoFactor: Boolean(account.totpSecret),
    passwordLogin: account.passwordLogin,
    lastLoginAt: account.lastLoginAt,
    createdAt: account.createdAt,
  };
}

export const getAccount = (id: string) => getDb().select().from(accounts).where(eq(accounts.id, id)).get();
export const getAccountByUsername = (username: string) =>
  getDb().select().from(accounts).where(eq(accounts.username, username.trim().toLowerCase())).get();
/** Emails are stored trimmed and lowercase: `Lea@Example.com ` finds `lea@example.com`. */
export const getAccountByEmail = (email: string) =>
  getDb().select().from(accounts).where(eq(accounts.email, email.trim().toLowerCase())).get();

/** What the sign-in field is compared on: trimmed, lowercase. Also the rate limiters' key. */
export const normalizeLogin = (identifier: string) => identifier.trim().toLowerCase();

/**
 * The account a sign-in names: by its email or, for an account without one
 * yet (made before sign-in moved to the email), by its username. Usernames
 * can't contain `@`, so the two never collide.
 */
export function findAccountForLogin(identifier: string): AccountRow | undefined {
  const login = normalizeLogin(identifier);
  if (!login) return undefined;
  if (login.includes("@")) return getAccountByEmail(login);
  return getDb()
    .select()
    .from(accounts)
    .where(and(eq(accounts.username, login), isNull(accounts.email)))
    .get();
}

/** True when an account other than `exceptId` already signs in with this email. */
export function emailTaken(email: string, exceptId?: string): boolean {
  const other = getAccountByEmail(email);
  return Boolean(other && other.id !== exceptId);
}

/** A free username made from an email (or any hint): accounts still have one, internally, but nobody types it anymore. */
export function freeUsername(hint: string): string {
  const wanted =
    hint
      .split("@")[0]
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "")
      .replace(/^[^a-z0-9]+/, "")
      .slice(0, 24) || "user";
  const base = wanted.length >= 2 ? wanted : `${wanted}user`;
  let candidate = base;
  while (getAccountByUsername(candidate)) candidate = `${base}-${randomToken(4)}`;
  return candidate;
}

// The unique index compares bytes: one spelling per address.
const normalizeEmail = (email: string | null | undefined) => email?.trim().toLowerCase() || null;
export const listAccounts = () => getDb().select().from(accounts).orderBy(asc(accounts.createdAt)).all();
export const countAccounts = () => getDb().select({ n: count() }).from(accounts).get()?.n ?? 0;

export function countOwners(exceptId?: string): number {
  const where = exceptId ? and(eq(accounts.role, "owner"), ne(accounts.id, exceptId)) : eq(accounts.role, "owner");
  return getDb().select({ n: count() }).from(accounts).where(where).get()?.n ?? 0;
}

export interface AccountInput {
  username: string;
  name: string;
  email: string | null;
  role: AccountRole;
  eventIds: string[];
}

function setEvents(accountId: string, role: AccountRole, eventIds: string[]) {
  const db = getDb();
  db.delete(accountEvents).where(eq(accountEvents.accountId, accountId)).run();
  // Owners see every event: assignments would only go stale.
  if (role === "organizer" && eventIds.length) {
    db.insert(accountEvents)
      .values([...new Set(eventIds)].map((eventId) => ({ accountId, eventId })))
      .onConflictDoNothing()
      .run();
  }
}

export function createAccount(input: AccountInput & { passwordHash: string; passwordLogin?: boolean }): AccountRow {
  return getDb().transaction(() => {
    const row = getDb()
      .insert(accounts)
      .values({ id: newId(), username: input.username, name: input.name, email: normalizeEmail(input.email), role: input.role, passwordHash: input.passwordHash, passwordLogin: input.passwordLogin ?? true })
      .returning()
      .get();
    setEvents(row.id, input.role, input.eventIds);
    return row;
  });
}

/**
 * Sets fields directly. An email set here is trusted (an owner's, or a
 * confirmed one): it replaces any address the account was waiting to confirm.
 */
export function updateAccount(id: string, input: Partial<AccountInput>): AccountRow | undefined {
  return getDb().transaction(() => {
    const { eventIds, ...rest } = input;
    const fields: Partial<typeof accounts.$inferInsert> = { ...rest };
    if (rest.email !== undefined) Object.assign(fields, { email: normalizeEmail(rest.email), ...NO_PENDING_EMAIL });
    const row = Object.keys(fields).length
      ? getDb().update(accounts).set(fields).where(eq(accounts.id, id)).returning().get()
      : getAccount(id);
    if (row && (eventIds !== undefined || fields.role !== undefined)) setEvents(id, row.role, eventIds ?? accountEventIds(id));
    return row;
  });
}

/** Also signs the account out everywhere: older cookies carry the old version. */
/**
 * Also unlinks single sign-on: a new password is how an account is taken back
 * after a compromise, and an identity linked by the intruder must not survive it.
 */
export function setAccountPassword(id: string, passwordHash: string): void {
  getDb()
    .update(accounts)
    .set({ passwordHash, passwordLogin: true, oidcSubject: null, sessionVersion: sql`${accounts.sessionVersion} + 1` })
    .where(eq(accounts.id, id))
    .run();
}

export const EMAIL_CONFIRM_HOURS = 24;
const NO_PENDING_EMAIL = { pendingEmail: null, emailTokenHash: null, emailTokenExpiresAt: null };
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Records a new address the account asked for itself, and returns the token
 * of the link that confirms it (only its hash is stored; a new request
 * replaces the previous link). Until then the address signs nothing in and
 * blocks no one.
 */
export function requestEmailChange(id: string, email: string): { token: string; expiresAt: number } {
  const token = randomToken(32);
  const expiresAt = Date.now() + EMAIL_CONFIRM_HOURS * 3_600_000;
  getDb()
    .update(accounts)
    .set({ pendingEmail: normalizeEmail(email), emailTokenHash: hashToken(token), emailTokenExpiresAt: expiresAt })
    .where(eq(accounts.id, id))
    .run();
  return { token, expiresAt };
}

export function cancelEmailChange(id: string): void {
  getDb().update(accounts).set(NO_PENDING_EMAIL).where(eq(accounts.id, id)).run();
}

/** The account waiting for the confirmation link this token is from, if it still works. */
export function findEmailChange(token: unknown, now = Date.now()): AccountRow | undefined {
  if (typeof token !== "string" || !/^[a-z0-9]{32}$/.test(token)) return undefined;
  const hash = hashToken(token);
  const row = getDb()
    .select()
    .from(accounts)
    .where(and(eq(accounts.emailTokenHash, hash), gt(accounts.emailTokenExpiresAt, now)))
    .get();
  // Found by its hash; compared again in constant time all the same.
  if (!row?.emailTokenHash || !row.pendingEmail || !timingSafeEqual(Buffer.from(row.emailTokenHash), Buffer.from(hash))) return undefined;
  return row;
}

export type ConfirmEmailResult = { ok: true; account: AccountRow } | { ok: false; reason: "invalid" | "taken" };

/** Opens the confirmation link: the pending address becomes the sign-in address, once. */
export function confirmEmailChange(token: string): ConfirmEmailResult {
  return getDb().transaction((): ConfirmEmailResult => {
    const row = findEmailChange(token);
    if (!row) return { ok: false, reason: "invalid" };
    // Another account got it in the meantime (an owner set it, an invitation was accepted).
    if (emailTaken(row.pendingEmail!, row.id)) {
      getDb().update(accounts).set(NO_PENDING_EMAIL).where(eq(accounts.id, row.id)).run();
      return { ok: false, reason: "taken" };
    }
    const account = getDb()
      .update(accounts)
      .set({ email: row.pendingEmail, ...NO_PENDING_EMAIL })
      .where(eq(accounts.id, row.id))
      .returning()
      .get();
    return { ok: true, account };
  });
}

export function deleteAccount(id: string): boolean {
  return getDb().delete(accounts).where(eq(accounts.id, id)).run().changes > 0;
}

export function touchLogin(id: string): void {
  getDb().update(accounts).set({ lastLoginAt: Date.now() }).where(eq(accounts.id, id)).run();
}

/** Accounts that manage an event (organizers assigned to it, and every owner). */
export function accountsForEvent(eventId: string): AccountRow[] {
  const owners = getDb().select().from(accounts).where(eq(accounts.role, "owner")).all();
  const organizers = getDb()
    .select({ account: accounts })
    .from(accountEvents)
    .innerJoin(accounts, eq(accounts.id, accountEvents.accountId))
    .where(eq(accountEvents.eventId, eventId))
    .all()
    .map((r) => r.account);
  return [...owners, ...organizers];
}
