import "server-only";
import type { EmailMode } from "@/components/admin/ProfileForm";
import { config } from "@/lib/config";
import type { AccountRole } from "@/lib/db/schema";
import { mailEnabled } from "@/lib/mail/settings";

/** How an account may change its own sign-in address; the same rules as PATCH /api/admin/me. */
export function emailModeFor(role: AccountRole): EmailMode {
  if (config.demo.enabled) return "locked";
  if (mailEnabled()) return "confirm";
  return role === "owner" ? "direct" : "askOwner";
}
