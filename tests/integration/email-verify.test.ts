import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
  vi.doUnmock("@/lib/auth/session");
  vi.doUnmock("@/lib/mail/outbox");
  vi.restoreAllMocks();
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "photos.example.test" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
}));

const ORIGIN = "https://photos.example.test";

/**
 * Loads the app with a fake admin session (what the cookie would hold) and,
 * when `smtp`, email set up; mails are queued, not sent.
 */
async function app(options: { smtp: boolean; session?: Record<string, unknown> }) {
  env = await freshEnv({ PUBLIC_URL: ORIGIN, ...(options.smtp ? { SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525" } : {}) });
  const session: Record<string, unknown> = { save: async () => {}, destroy: () => {}, ...options.session };
  vi.doMock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getAdminSession: async () => session }));
  vi.doMock("@/lib/mail/outbox", async (importOriginal) => ({ ...(await importOriginal<object>()), processOutbox: async () => {} }));
  const accounts = await import("@/lib/accounts");
  const { PATCH } = await import("@/app/api/admin/me/route");
  const signInAs = (account: { id: string; sessionVersion: number }, extra: Record<string, unknown> = {}) =>
    Object.assign(session, { accountId: account.id, version: account.sessionVersion, authMethod: "password", authAt: Date.now(), ...extra });
  const patch = async (body: unknown) => {
    const res = await PATCH(new Request(`${ORIGIN}/api/admin/me`, { method: "PATCH", headers: { origin: ORIGIN, host: "photos.example.test", "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const outbox = async () => {
    const { getDb } = await import("@/lib/db/client");
    const { outbox } = await import("@/lib/db/schema");
    return getDb().select().from(outbox).all();
  };
  return { accounts, session, signInAs, patch, outbox };
}

const tokenIn = (text: string) => /\/admin\/confirm-email\/([a-z0-9]{32})/.exec(text)?.[1];

describe("confirming a new sign-in address", () => {
  it("keeps a requested address pending until its link is opened, once: it signs nothing in and blocks no one", async () => {
    const { accounts } = await app({ smtp: true });
    const { verifyLogin } = await import("@/lib/auth/admin");
    const lea = accounts.createAccount({ username: "lea", name: "", email: "lea@example.test", role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("lea-password-1") });
    const { token } = accounts.requestEmailChange(lea.id, " New@Example.test ");
    expect(accounts.getAccount(lea.id)).toMatchObject({ email: "lea@example.test", pendingEmail: "new@example.test" });
    // Only its hash is stored.
    expect(accounts.getAccount(lea.id)!.emailTokenHash).not.toContain(token);
    expect(await verifyLogin("new@example.test", "lea-password-1")).toBeNull();
    expect(accounts.emailTaken("new@example.test")).toBe(false);

    expect(accounts.findEmailChange("not-a-token")).toBeUndefined();
    expect(accounts.findEmailChange("a".repeat(32))).toBeUndefined();
    expect(accounts.confirmEmailChange(token)).toMatchObject({ ok: true, account: { email: "new@example.test", pendingEmail: null } });
    expect(accounts.confirmEmailChange(token)).toEqual({ ok: false, reason: "invalid" });
    expect(await verifyLogin("new@example.test", "lea-password-1")).toMatchObject({ id: lea.id });
    expect(await verifyLogin("lea@example.test", "lea-password-1")).toBeNull();
  });

  it("refuses an expired link, and one whose address another account took meanwhile", async () => {
    const { accounts } = await app({ smtp: true });
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: "x" });
    const { token, expiresAt } = accounts.requestEmailChange(lea.id, "max@example.test");
    expect(expiresAt - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(accounts.findEmailChange(token, expiresAt + 1)).toBeUndefined();

    // Pending, it didn't stop an owner from giving the address to someone else.
    const max = accounts.createAccount({ username: "max", name: "", email: "max@example.test", role: "organizer", eventIds: [], passwordHash: "x" });
    expect(accounts.confirmEmailChange(token)).toEqual({ ok: false, reason: "taken" });
    expect(accounts.getAccount(lea.id)).toMatchObject({ email: null, pendingEmail: null, emailTokenHash: null });
    expect(accounts.getAccount(max.id)!.email).toBe("max@example.test");
  });

  it("an address set by an owner replaces one waiting for confirmation", async () => {
    const { accounts } = await app({ smtp: true });
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: "x" });
    const { token } = accounts.requestEmailChange(lea.id, "mine@example.test");
    accounts.updateAccount(lea.id, { email: "set@example.test" });
    expect(accounts.getAccount(lea.id)).toMatchObject({ email: "set@example.test", pendingEmail: null });
    expect(accounts.confirmEmailChange(token)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("PATCH /api/admin/me, the account's own address", () => {
  it("with email set up: needs the password, then mails a link to the new address and tells the old one", async () => {
    const { accounts, signInAs, patch, outbox } = await app({ smtp: true });
    const lea = accounts.createAccount({ username: "lea", name: "", email: "lea@example.test", role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("lea-password-1") });
    signInAs(lea);
    expect((await patch({ email: "new@example.test" })).json.details).toEqual({ currentPassword: "required" });
    expect((await patch({ email: "new@example.test", currentPassword: "nope" })).status).toBe(401);

    const res = await patch({ email: "New@Example.test", currentPassword: "lea-password-1" });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ confirming: true, account: { email: "lea@example.test", pendingEmail: "new@example.test" } });
    const mails = await outbox();
    const confirm = mails.find((m) => m.to === "new@example.test")!;
    expect(confirm.kind).toBe("email_confirm");
    expect(mails.find((m) => m.to === "lea@example.test")).toMatchObject({ kind: "email_change" });
    expect(mails.find((m) => m.to === "lea@example.test")!.text).not.toMatch(/confirm-email/);

    const token = tokenIn(confirm.text)!;
    const { POST } = await import("@/app/api/admin/confirm-email/[token]/route");
    const open = (t: string) => POST(new Request(`${ORIGIN}/api/admin/confirm-email/${t}`, { method: "POST", headers: { origin: ORIGIN, host: "photos.example.test" } }), { params: Promise.resolve({ token: t }) });
    expect((await open(token)).status).toBe(200);
    expect(accounts.getAccount(lea.id)!.email).toBe("new@example.test");
    expect((await open(token)).status).toBe(404);
  });

  it("limits confirmation emails per account", async () => {
    const { accounts, signInAs, patch } = await app({ smtp: true });
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("lea-password-1") });
    signInAs(lea);
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await patch({ email: `lea${i}@example.test`, currentPassword: "lea-password-1" })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("asks for the password of an account linked to single sign-on too", async () => {
    const { accounts, signInAs, patch } = await app({ smtp: true });
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("lea-password-1") });
    accounts.getAccount(lea.id);
    const { linkAccount } = await import("@/lib/auth/oidc");
    linkAccount(lea.id, { subject: "https://idp.example.test|u-1", email: null, emailVerified: false, name: "", username: null });
    signInAs(lea, { authMethod: "sso" });
    expect((await patch({ email: "lea@example.test" })).json.details).toEqual({ currentPassword: "required" });
  });

  it("an account without a password must have signed in through its provider in the last 10 minutes", async () => {
    const { accounts, signInAs, patch } = await app({ smtp: true });
    const sso = accounts.createAccount({ username: "max", name: "", email: null, role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("unknown-to-all"), passwordLogin: false });
    signInAs(sso, { authMethod: "sso", authAt: Date.now() - 11 * 60_000 });
    expect((await patch({ email: "max@example.test" })).json).toMatchObject({ details: { sso: "reauth" } });
    signInAs(sso, { authMethod: "password", authAt: Date.now() });
    expect((await patch({ email: "max@example.test" })).json).toMatchObject({ details: { sso: "reauth" } });
    signInAs(sso, { authMethod: "sso", authAt: Date.now() - 60_000 });
    expect((await patch({ email: "max@example.test" })).json).toMatchObject({ confirming: true, account: { pendingEmail: "max@example.test" } });
  });

  it("without email set up: an organizer asks an owner; an owner, re-authenticated, sets their own", async () => {
    const { accounts, signInAs, patch } = await app({ smtp: false });
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("lea-password-1") });
    signInAs(lea);
    const refused = await patch({ email: "lea@example.test", currentPassword: "lea-password-1" });
    expect(refused.status).toBe(403);
    expect(refused.json.details).toEqual({ email: "ask_owner" });

    const boss = accounts.createAccount({ username: "boss", name: "", email: null, role: "owner", eventIds: [], passwordHash: accounts.hashPassword("boss-password-1") });
    signInAs(boss);
    expect((await patch({ email: "boss@example.test" })).json.details).toEqual({ currentPassword: "required" });
    expect((await patch({ email: "boss@example.test", currentPassword: "boss-password-1" })).json).toMatchObject({ confirming: false, account: { email: "boss@example.test" } });
  });

  it("can cancel an address waiting for confirmation", async () => {
    const { accounts, signInAs, patch } = await app({ smtp: true });
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: accounts.hashPassword("lea-password-1") });
    signInAs(lea);
    await patch({ email: "lea@example.test", currentPassword: "lea-password-1" });
    expect((await patch({ cancelPendingEmail: true })).json.account.pendingEmail).toBeNull();
  });
});

describe("single sign-on and unconfirmed addresses", () => {
  it("never links by an address waiting for confirmation, and marks the accounts it creates as without a password", async () => {
    env = await freshEnv({ OIDC_ISSUER: "https://idp.example.test", OIDC_CLIENT_ID: "guestroll", OIDC_CLIENT_SECRET: "s", OIDC_LINK_BY_EMAIL: "true", OIDC_AUTO_CREATE: "true" });
    const accounts = await import("@/lib/accounts");
    const oidc = await import("@/lib/auth/oidc");
    const lea = accounts.createAccount({ username: "lea", name: "", email: null, role: "organizer", eventIds: [], passwordHash: "x" });
    accounts.requestEmailChange(lea.id, "victim@example.test");
    const resolved = oidc.resolveAccount({ subject: "https://idp.example.test|v", email: "victim@example.test", emailVerified: true, name: "", username: "victim" });
    // A new account for the provider's (verified) address; the pending one is untouched.
    expect(resolved).toMatchObject({ account: { email: "victim@example.test", passwordLogin: false } });
    expect("account" in resolved && resolved.account.id).not.toBe(lea.id);
    expect(accounts.getAccount(lea.id)!.oidcSubject).toBeNull();
    // A password set later makes it a password account again.
    const id = "account" in resolved ? resolved.account.id : "";
    accounts.setAccountPassword(id, accounts.hashPassword("now-a-password-1"));
    expect(accounts.getAccount(id)!.passwordLogin).toBe(true);
  });
});
