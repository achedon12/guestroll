import "server-only";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { cache } from "react";
import {
  accountEventIds,
  countAccounts,
  createAccount,
  emailTaken,
  findAccountForLogin,
  getAccount,
  getAccountByUsername,
  hashPassword,
  setAccountPassword,
  updateAccount,
} from "@/lib/accounts";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db/client";
import { accounts, type AccountRow } from "@/lib/db/schema";
import type { AdminScope } from "@/lib/policy";
import { randomToken } from "@/lib/security/ids";
import { deleteSetting, readSetting } from "@/lib/settings";
import { getAdminSession } from "./session";

/** The signed-in admin, re-read from the database on every request. */
export interface AdminIdentity {
  id: string;
  username: string;
  name: string;
  email: string | null;
  role: AccountRow["role"];
  scope: AdminScope;
}

// Before accounts existed, the single admin password lived in `settings`.
const LEGACY_HASH_KEY = "admin_password_hash";
const LEGACY_VERSION_KEY = "admin_password_version";

/** The account whose password ADMIN_PASSWORD controls; its password can't be changed from the UI. */
export const passwordManagedByEnv = (account: Pick<AccountRow, "username">): boolean =>
  Boolean(config.adminPassword) && account.username === config.adminUsername;

function printGenerated(login: { email: string | null; username: string }, password: string) {
  const signIn = login.email ? `email: ${login.email}` : `username: ${login.username}`;
  const lines = ["Guestroll admin account (shown once):", signIn, `password: ${password}`, "Change it in Admin → Settings, or set ADMIN_PASSWORD."];
  const width = Math.max(...lines.map((l) => l.length)) + 4;
  const row = (text: string) => `  │  ${text.padEnd(width - 4)}  │`;
  console.log(["", `  ┌${"─".repeat(width)}┐`, ...lines.map(row), `  └${"─".repeat(width)}┘`, ""].join("\n"));
}

let bootstrapped = false;

/** The demo's nightly reset replaces the database: bootstrap must run again on the new one. */
export function forgetBootstrap(): void {
  bootstrapped = false;
}

/**
 * Runs once per process. The first start creates the owner account: from
 * ADMIN_PASSWORD, from the single password of a pre-accounts install, or
 * generated and printed to the logs. There is no public "create the admin"
 * page that a stranger could reach first. Afterwards, ADMIN_PASSWORD keeps
 * that account's password in sync.
 *
 * That account (named by ADMIN_USERNAME) signs in with ADMIN_EMAIL while it
 * has no email of its own and no other account uses that address.
 */
export function bootstrapAdmin(): void {
  if (bootstrapped) return;
  bootstrapped = true;
  reportClearedEmails();
  const username = config.adminUsername;
  const email = config.adminEmail || null;

  if (countAccounts() === 0) {
    const legacy = readSetting(LEGACY_HASH_KEY);
    let passwordHash: string;
    if (config.adminPassword) passwordHash = hashPassword(config.adminPassword);
    else if (legacy) passwordHash = legacy;
    else {
      const generated = randomToken(16);
      passwordHash = hashPassword(generated);
      printGenerated({ email, username }, generated);
    }
    createAccount({ username, name: "", email, role: "owner", eventIds: [], passwordHash });
    deleteSetting(LEGACY_HASH_KEY);
    deleteSetting(LEGACY_VERSION_KEY);
    return;
  }

  if (config.adminPassword) {
    const account = getAccountByUsername(username);
    if (!account) {
      const free = email && !emailTaken(email) ? email : null;
      createAccount({ username, name: "", email: free, role: "owner", eventIds: [], passwordHash: hashPassword(config.adminPassword) });
    } else {
      if (!bcrypt.compareSync(config.adminPassword, account.passwordHash)) setAccountPassword(account.id, hashPassword(config.adminPassword));
      // The env account is the way back in: it is always an owner.
      if (account.role !== "owner") getDb().update(accounts).set({ role: "owner" }).where(eq(accounts.id, account.id)).run();
    }
  }
  seedOwnerEmail();
}

/**
 * ADMIN_EMAIL becomes the sign-in address of the ADMIN_USERNAME owner while
 * that account has none: an install upgraded from username sign-in signs in
 * with the address it already set for alerts. Never replaces an address the
 * account has, never takes one another account signs in with.
 */
function seedOwnerEmail(): void {
  const email = config.adminEmail;
  if (!email) return;
  const account = getAccountByUsername(config.adminUsername);
  if (!account || account.email || account.role !== "owner") return;
  if (emailTaken(email, account.id)) {
    console.warn(`[accounts] ADMIN_EMAIL (${email}) already signs another account in: "${account.username}" keeps signing in with its username until it gets an email.`);
    return;
  }
  updateAccount(account.id, { email });
  console.log(`[accounts] "${account.username}" now signs in with ${email} (ADMIN_EMAIL).`);
}

// Left by the migration that moved sign-in to the email (drizzle/0025).
const CLEARED_EMAILS_KEY = "accounts_email_cleared";

/** Says once, in the logs, which accounts lost an email they shared with an older account. */
function reportClearedEmails(): void {
  const raw = readSetting(CLEARED_EMAILS_KEY);
  if (raw === undefined) return;
  deleteSetting(CLEARED_EMAILS_KEY);
  let cleared: { username: string; email: string }[] = [];
  try {
    cleared = JSON.parse(raw) as typeof cleared;
  } catch {
    return;
  }
  for (const { username, email } of cleared) {
    console.warn(`[accounts] ${email} was the email of several accounts: the oldest keeps it; "${username}" lost it and signs in with its username until it adds another one.`);
  }
}

// Compared against when no account matches, so an unknown email takes as long
// as a wrong password and addresses can't be probed by timing.
const DUMMY_HASH = bcrypt.hashSync("guestroll-dummy-password", 12);

/** `identifier`: an email, or the username of an account that has no email yet. */
export async function verifyLogin(identifier: string, password: string): Promise<AccountRow | null> {
  bootstrapAdmin();
  const account = findAccountForLogin(identifier);
  const ok = await bcrypt.compare(password, account?.passwordHash ?? DUMMY_HASH);
  return ok && account ? account : null;
}

export function verifyAccountPassword(account: AccountRow, password: string): Promise<boolean> {
  return bcrypt.compare(password, account.passwordHash);
}

export function changePassword(account: AccountRow, plain: string): void {
  if (passwordManagedByEnv(account)) throw new Error("Password is managed by ADMIN_PASSWORD");
  setAccountPassword(account.id, hashPassword(plain));
}

export function identityOf(account: AccountRow): AdminIdentity {
  return {
    id: account.id,
    username: account.username,
    name: account.name,
    email: account.email,
    role: account.role,
    scope: account.role === "owner" ? { all: true } : { all: false, eventIds: accountEventIds(account.id) },
  };
}

/**
 * The signed-in account, read once per request (`React.cache`): the panel
 * layout, a settings layout and the page all ask. Outside a render (route
 * handlers) it runs every time.
 */
export const getAdmin = cache(async function getAdmin(): Promise<AdminIdentity | null> {
  const session = await getAdminSession();
  if (!session.accountId) return null;
  const account = getAccount(session.accountId);
  if (!account || account.sessionVersion !== session.version) return null;
  return identityOf(account);
});
