import { NextResponse } from "next/server";
import { emailTaken, getAccount, toAccountDto, updateAccount } from "@/lib/accounts";
import { verifyAccountPassword } from "@/lib/auth/admin";
import { config } from "@/lib/config";
import { apiError, readJson, requireAdmin } from "@/lib/http";
import { parseAccountInput } from "@/lib/validation";

export async function GET(request: Request) {
  const { admin, denied } = await requireAdmin(request);
  if (denied) return denied;
  return NextResponse.json({ account: toAccountDto(getAccount(admin.id)!) });
}

/**
 * Anyone can change their own display name and email; role and events are the
 * owners' call. The email is what the account signs in with: changing it (or
 * adding the first one, which retires the username) asks for the current
 * password, so a stolen session alone can't lock its owner out. Except for an
 * account linked to single sign-on, which signs in through its provider
 * whatever the address, and whose password nobody may know.
 */
export async function PATCH(request: Request) {
  const { admin, denied } = await requireAdmin(request);
  if (denied) return denied;
  const body = (await readJson(request)) as Record<string, unknown> | undefined;
  const parsed = parseAccountInput({ name: body?.name, email: body?.email }, true);
  if (!parsed.ok) return apiError("bad_request", parsed.errors);
  const { name, email } = parsed.value;
  const account = getAccount(admin.id)!;

  if (email !== undefined && email !== account.email) {
    // The demo's account is shared: one visitor must not lock the others out.
    if (config.demo.enabled) return apiError("forbidden", { demo: "disabled" });
    if (emailTaken(email, account.id)) return apiError("bad_request", { email: "taken" });
    if (!account.oidcSubject) {
      const current = typeof body?.currentPassword === "string" ? body.currentPassword : "";
      if (!current) return apiError("bad_request", { currentPassword: "required" });
      if (!(await verifyAccountPassword(account, current))) return apiError("unauthorized", { currentPassword: "invalid" });
    }
  }
  return NextResponse.json({ account: toAccountDto(updateAccount(admin.id, { name, email })!) });
}
