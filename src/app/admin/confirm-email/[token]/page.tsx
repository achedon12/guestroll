import type { Metadata } from "next";
import { AuthShell } from "@/components/admin/AuthShell";
import { ConfirmEmailForm } from "@/components/admin/ConfirmEmailForm";
import { findEmailChange } from "@/lib/accounts";
import { config } from "@/lib/config";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
// The link is a credential: no indexing, no referrer to the sites linked from the page.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ConfirmEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const pending = config.demo.enabled ? undefined : findEmailChange(token);
  const t = await getT();
  return (
    <AuthShell
      appName={config.appName}
      title={t("admin.confirmEmail.title")}
      lead={pending ? t("admin.confirmEmail.hint", { email: pending.pendingEmail! }) : t("admin.confirmEmail.invalid")}
    >
      {pending && <ConfirmEmailForm token={token} />}
    </AuthShell>
  );
}
