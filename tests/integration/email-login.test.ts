import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => {
  env?.cleanup();
  vi.restoreAllMocks();
});

const root = path.resolve(__dirname, "../..");
// 0.8.0, the last release where people signed in with a username.
const BEFORE_EMAIL_LOGIN = 25;

/** A database as 0.8.0 left it, in `dir`, holding these accounts. */
function before(dir: string, rows: { username: string; email: string | null; createdAt: number }[]) {
  const folder = path.join(dir, "migrations");
  fs.mkdirSync(path.join(folder, "meta"), { recursive: true });
  const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.slice(0, BEFORE_EMAIL_LOGIN);
  fs.writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify(journal));
  for (const entry of journal.entries) fs.copyFileSync(path.join(root, "drizzle", `${entry.tag}.sql`), path.join(folder, `${entry.tag}.sql`));
  const sqlite = new Database(path.join(dir, "guestroll.db"));
  migrate(drizzle(sqlite), { migrationsFolder: folder });
  const insert = sqlite.prepare("insert into accounts (id, username, email, password_hash, role, created_at) values (?, ?, ?, ?, 'owner', ?)");
  const hash = bcrypt.hashSync("old-password", 4);
  rows.forEach((row, i) => insert.run(`00000000-0000-4000-8000-00000000000${i}`, row.username, row.email, hash, row.createdAt));
  sqlite.close();
}

describe("signing in with an email", () => {
  it("finds the account by its email, whatever the case and spaces", async () => {
    env = await freshEnv();
    const { createAccount, hashPassword } = await import("@/lib/accounts");
    const { verifyLogin } = await import("@/lib/auth/admin");
    createAccount({ username: "lea", name: "", email: "Lea@Example.test", role: "organizer", eventIds: [], passwordHash: hashPassword("lea-password-1") });
    expect(await verifyLogin("lea@example.test", "lea-password-1")).toMatchObject({ username: "lea", email: "lea@example.test" });
    expect(await verifyLogin("  LEA@EXAMPLE.TEST ", "lea-password-1")).toMatchObject({ username: "lea" });
    expect(await verifyLogin("lea@example.test", "wrong-password")).toBeNull();
  });

  it("keeps the username for an account without an email, and only for it", async () => {
    env = await freshEnv();
    const { createAccount, hashPassword, updateAccount } = await import("@/lib/accounts");
    const { verifyLogin } = await import("@/lib/auth/admin");
    const old = createAccount({ username: "olduser", name: "", email: null, role: "organizer", eventIds: [], passwordHash: hashPassword("old-password-1") });
    expect(await verifyLogin("OldUser", "old-password-1")).toMatchObject({ id: old.id });
    // Once it has an email, that's how it signs in: the username no longer does.
    updateAccount(old.id, { email: "old@example.test" });
    expect(await verifyLogin("olduser", "old-password-1")).toBeNull();
    expect(await verifyLogin("old@example.test", "old-password-1")).toMatchObject({ id: old.id });
  });

  it("compares a password even for an unknown email, so it can't be told apart by timing", async () => {
    env = await freshEnv();
    const { verifyLogin } = await import("@/lib/auth/admin");
    const compare = vi.spyOn(bcrypt, "compare");
    expect(await verifyLogin("nobody@example.test", "whatever-password")).toBeNull();
    expect(await verifyLogin("nobody", "whatever-password")).toBeNull();
    expect(compare).toHaveBeenCalledTimes(2);
  });

  it("allows one account per email", async () => {
    env = await freshEnv();
    const { createAccount, emailTaken } = await import("@/lib/accounts");
    const lea = createAccount({ username: "lea", name: "", email: "lea@example.test", role: "organizer", eventIds: [], passwordHash: "x" });
    expect(emailTaken("LEA@example.test")).toBe(true);
    expect(emailTaken("lea@example.test", lea.id)).toBe(false);
    // The index itself refuses a second one, spelled differently or not.
    expect(() => createAccount({ username: "lea2", name: "", email: " Lea@Example.test", role: "organizer", eventIds: [], passwordHash: "x" })).toThrow(/UNIQUE/);
    // Accounts without an email are many.
    createAccount({ username: "a1", name: "", email: null, role: "organizer", eventIds: [], passwordHash: "x" });
    createAccount({ username: "a2", name: "", email: null, role: "organizer", eventIds: [], passwordHash: "x" });
  });

  it("makes a free username from the email", async () => {
    env = await freshEnv();
    const { createAccount, freeUsername } = await import("@/lib/accounts");
    expect(freeUsername("Lea.Martin+events@example.test")).toBe("lea.martinevents");
    expect(freeUsername("lea@example.test")).toBe("lea");
    createAccount({ username: "lea", name: "", email: "lea@example.test", role: "organizer", eventIds: [], passwordHash: "x" });
    expect(freeUsername("lea@other.test")).toMatch(/^lea-[a-z0-9]{4}$/);
    expect(freeUsername("x@example.test")).toBe("xuser");
    expect(freeUsername("+++@example.test")).toBe("user");
  });
});

describe("the sign-in route", () => {
  const attempt = async (body: Record<string, unknown>) => {
    const { POST } = await import("@/app/api/admin/login/route");
    const res = await POST(
      new Request("http://guestroll.test/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://guestroll.test", host: "guestroll.test" },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: await res.json() };
  };

  it("answers the same for an unknown email and a wrong password", async () => {
    env = await freshEnv({ ADMIN_EMAIL: "host@example.test" });
    const unknown = await attempt({ email: "nobody@example.test", password: "test-admin-password" });
    const wrong = await attempt({ email: "host@example.test", password: "not-the-password" });
    expect(unknown).toEqual(wrong);
    expect(unknown.status).toBe(401);
  });

  it("counts guesses per email whatever its case or spaces, and per username", async () => {
    env = await freshEnv({ ADMIN_EMAIL: "host@example.test", RATE_LIMIT_LOGIN_PER_MINUTE: "2" });
    expect((await attempt({ email: "host@example.test", password: "wrong-1" })).status).toBe(401);
    expect((await attempt({ email: " HOST@Example.test ", password: "wrong-2" })).status).toBe(401);
    // Third guess at the same address, spelled differently: refused before the password is checked.
    expect((await attempt({ email: "Host@example.TEST", password: "test-admin-password" })).status).toBe(429);
    // Another address has its own budget; the old `username` field is read the same way.
    expect((await attempt({ username: "someone@example.test", password: "wrong-3" })).status).toBe(401);
  });

  it("no longer takes the password alone for an owner that has an email", async () => {
    env = await freshEnv({ ADMIN_EMAIL: "host@example.test" });
    expect((await attempt({ password: "test-admin-password" })).status).toBe(401);
    expect((await attempt({ email: "admin", password: "test-admin-password" })).status).toBe(401);
  });
});

describe("ADMIN_EMAIL", () => {
  it("is the sign-in address of the owner made on first start", async () => {
    env = await freshEnv({ ADMIN_PASSWORD: "env-password-123", ADMIN_EMAIL: "Host@Example.test" });
    const admin = await import("@/lib/auth/admin");
    admin.bootstrapAdmin();
    expect(await admin.verifyLogin("host@example.test", "env-password-123")).toMatchObject({ username: "admin", role: "owner", email: "host@example.test" });
    // It has an email: its username no longer signs it in.
    expect(await admin.verifyLogin("admin", "env-password-123")).toBeNull();
  });

  it("prints the email with the generated password", async () => {
    env = await freshEnv({ ADMIN_PASSWORD: "", ADMIN_EMAIL: "host@example.test" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const admin = await import("@/lib/auth/admin");
    admin.bootstrapAdmin();
    const printed = log.mock.calls.flat().join("\n");
    expect(printed).toContain("email: host@example.test");
    const generated = printed.match(/password: ([a-z0-9]{16})/)?.[1];
    expect(await admin.verifyLogin("host@example.test", generated!)).not.toBeNull();
  });

  it("gives an upgraded owner without an email that address, on the next start", async () => {
    env = await freshEnv({ ADMIN_PASSWORD: "env-password-123" });
    let admin = await import("@/lib/auth/admin");
    admin.bootstrapAdmin();
    expect(await admin.verifyLogin("admin", "env-password-123")).not.toBeNull();

    vi.resetModules();
    vi.stubEnv("ADMIN_EMAIL", "host@example.test");
    vi.spyOn(console, "log").mockImplementation(() => {});
    admin = await import("@/lib/auth/admin");
    admin.bootstrapAdmin();
    expect(await admin.verifyLogin("host@example.test", "env-password-123")).toMatchObject({ username: "admin" });
  });

  it("never replaces an email the owner has, nor takes one another account signs in with", async () => {
    env = await freshEnv({ ADMIN_PASSWORD: "env-password-123" });
    let admin = await import("@/lib/auth/admin");
    let accounts = await import("@/lib/accounts");
    admin.bootstrapAdmin();
    accounts.createAccount({ username: "lea", name: "", email: "lea@example.test", role: "organizer", eventIds: [], passwordHash: "x" });

    // Taken by Léa: the owner keeps signing in with its username.
    vi.resetModules();
    vi.stubEnv("ADMIN_EMAIL", "lea@example.test");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    admin = await import("@/lib/auth/admin");
    accounts = await import("@/lib/accounts");
    admin.bootstrapAdmin();
    expect(accounts.getAccountByUsername("admin")!.email).toBeNull();
    expect(warn.mock.calls.flat().join("\n")).toContain("ADMIN_EMAIL (lea@example.test) already signs another account in");
    expect(await admin.verifyLogin("admin", "env-password-123")).not.toBeNull();

    // An address of its own stays.
    accounts.updateAccount(accounts.getAccountByUsername("admin")!.id, { email: "boss@example.test" });
    vi.resetModules();
    vi.stubEnv("ADMIN_EMAIL", "other@example.test");
    admin = await import("@/lib/auth/admin");
    accounts = await import("@/lib/accounts");
    admin.bootstrapAdmin();
    expect(accounts.getAccountByUsername("admin")!.email).toBe("boss@example.test");
  });
});

describe("the migration to email sign-in", () => {
  it("normalizes emails and keeps a shared one on the oldest account only, deleting nobody", async () => {
    env = await freshEnv({ ADMIN_PASSWORD: "" });
    before(env.dir, [
      { username: "newer", email: "lea@example.test", createdAt: 2000 },
      { username: "oldest", email: " Lea@Example.TEST ", createdAt: 1000 },
      { username: "newest", email: "LEA@example.test", createdAt: 3000 },
      { username: "bob", email: "Bob@Example.test", createdAt: 1500 },
      { username: "blank", email: "  ", createdAt: 1600 },
      { username: "none", email: null, createdAt: 1700 },
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { listAccounts } = await import("@/lib/accounts");
    const { bootstrapAdmin, verifyLogin } = await import("@/lib/auth/admin");
    const { readSetting } = await import("@/lib/settings");
    const emails = Object.fromEntries(listAccounts().map((a) => [a.username, a.email]));
    expect(emails).toEqual({ oldest: "lea@example.test", newer: null, newest: null, bob: "bob@example.test", blank: null, none: null });
    // Addresses kept by the migration were set by the operator: confirmed, nothing pending; passwords stay usable.
    expect(listAccounts().every((a) => a.pendingEmail === null && a.emailTokenHash === null && a.passwordLogin)).toBe(true);

    // Said once in the logs, at start.
    bootstrapAdmin();
    const said = warn.mock.calls.flat().join("\n");
    expect(said).toContain('"newer" lost it');
    expect(said).toContain('"newest" lost it');
    expect(said).not.toContain('"oldest"');
    expect(readSetting("accounts_email_cleared")).toBeUndefined();

    // Nobody is locked out: the oldest signs in with the address, the others with their username.
    expect(await verifyLogin("LEA@example.test", "old-password")).toMatchObject({ username: "oldest" });
    expect(await verifyLogin("newer", "old-password")).toMatchObject({ username: "newer" });
    expect(await verifyLogin("newest", "old-password")).toMatchObject({ username: "newest" });
    expect(await verifyLogin("bob@example.test", "old-password")).toMatchObject({ username: "bob" });
    expect(await verifyLogin("none", "old-password")).toMatchObject({ username: "none" });
  });

  it("leaves accounts without emails alone, and says nothing", async () => {
    env = await freshEnv({ ADMIN_PASSWORD: "" });
    before(env.dir, [
      { username: "admin", email: null, createdAt: 1000 },
      { username: "lea", email: null, createdAt: 2000 },
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { listAccounts } = await import("@/lib/accounts");
    const { bootstrapAdmin, verifyLogin } = await import("@/lib/auth/admin");
    expect(listAccounts().map((a) => a.email)).toEqual([null, null]);
    bootstrapAdmin();
    expect(warn).not.toHaveBeenCalled();
    expect(await verifyLogin("admin", "old-password")).toMatchObject({ username: "admin" });
    expect(await verifyLogin("lea", "old-password")).toMatchObject({ username: "lea" });
  });
});
