import { NextResponse } from "next/server";
import { cancelEmailChange, emailTaken, getAccount, requestEmailChange, toAccountDto, updateAccount } from "@/lib/accounts";
import { verifyAccountPassword } from "@/lib/auth/admin";
import { getAdminSession } from "@/lib/auth/session";
import { config } from "@/lib/config";
import { apiError, rateLimited, readJson, requireAdmin } from "@/lib/http";
import { getLocale } from "@/lib/i18n/server";
import { enqueueMail, processOutbox } from "@/lib/mail/outbox";
import { mailEnabled } from "@/lib/mail/settings";
import { confirmEmailMail, emailChangeMail } from "@/lib/mail/templates";
import { limiters } from "@/lib/security/limiters";
import { baseUrl } from "@/lib/urls";
import { parseAccountInput } from "@/lib/validation";

/** How recent a single sign-on must be for an account without a password to change its address. */
const SSO_REAUTH_MS = 10 * 60_000;

export async function GET(request: Request) {
  const { admin, denied } = await requireAdmin(request);
  if (denied) return denied;
  return NextResponse.json({ account: toAccountDto(getAccount(admin.id)!) });
}

/**
 * Anyone can change their own display name and email; role and events are the
 * owners' call. The email is what the account signs in with, so a new one
 * (or the first, which retires the username) needs:
 *
 * - the current password, for any account that has one (linked to single
 *   sign-on or not: whoever stole the session must not change it alone); an
 *   account created by single sign-on, without a password, must have signed in
 *   through its provider in the last 10 minutes instead;
 * - proof that the address is the person's: with email set up, it waits as
 *   `pendingEmail` until the link sent to it is opened (the current address is
 *   told). Without email, an organizer asks an owner (owners set addresses in
 *   Team, trusted); an owner, re-authenticated, sets their own.
 *
 * `{ cancelPendingEmail: true }` drops an address waiting for confirmation.
 */
export async function PATCH(request: Request) {
  const { admin, denied } = await requireAdmin(request);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as Record<string, unknown> | undefined;
  const parsed = parseAccountInput({ name: body?.name, email: body?.email }, true);
  if (!parsed.ok) return apiError("bad_request", parsed.errors);
  const { name, email } = parsed.value;
  const account = getAccount(admin.id)!;
  if (body?.cancelPendingEmail === true) cancelEmailChange(account.id);

  let confirming = false;
  const changing = email !== undefined && email !== account.email;
  if (changing) {
    // The demo's account is shared: one visitor must not lock the others out.
    if (config.demo.enabled) return apiError("forbidden", { demo: "disabled" });
    if (emailTaken(email!, account.id)) return apiError("bad_request", { email: "taken" });

    if (account.passwordLogin) {
      const current = typeof body?.currentPassword === "string" ? body.currentPassword : "";
      if (!current) return apiError("bad_request", { currentPassword: "required" });
      if (!(await verifyAccountPassword(account, current))) return apiError("unauthorized", { currentPassword: "invalid" });
    } else {
      const session = await getAdminSession();
      const fresh = session.authMethod === "sso" && typeof session.authAt === "number" && Date.now() - session.authAt <= SSO_REAUTH_MS;
      if (!fresh) return apiError("unauthorized", { sso: "reauth" });
    }

    if (mailEnabled()) {
      const limit = limiters.emailConfirm.consume(account.id);
      if (!limit.allowed) return rateLimited(limit.retryAfterMs);
      const { token, expiresAt } = requestEmailChange(account.id, email!);
      const origin = await baseUrl();
      const locale = await getLocale();
      enqueueMail({ to: email!, kind: "email_confirm", mail: confirmEmailMail({ app: config.appName, locale, email: email!, url: `${origin}/admin/confirm-email/${token}`, expiresAt }) });
      if (account.email) {
        enqueueMail({ to: account.email, kind: "email_change", mail: emailChangeMail({ app: config.appName, locale, email: email!, url: `${origin}/admin/settings/account` }) });
      }
      void processOutbox().catch((error) => console.error("[mail]", error));
      confirming = true;
    } else if (admin.role !== "owner") {
      return apiError("forbidden", { email: "ask_owner" });
    }
  }
  const fields = { ...(name !== undefined && { name }), ...(changing && !confirming && { email }) };
  const updated = updateAccount(admin.id, fields)!;
  return NextResponse.json({ account: toAccountDto(updated), confirming });
}
