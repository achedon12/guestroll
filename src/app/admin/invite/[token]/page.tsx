import type { Metadata } from "next";
import { AuthShell } from "@/components/admin/AuthShell";
import { InviteForm } from "@/components/admin/InviteForm";
import { config } from "@/lib/config";
import { getT } from "@/lib/i18n/server";
import { findInvitation } from "@/lib/invitations";

export const dynamic = "force-dynamic";
// The link is a credential: no indexing, no referrer to the sites linked from the page.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invitation = config.demo.enabled ? undefined : findInvitation(token);
  const t = await getT();
  return (
    <AuthShell appName={config.appName} title={t("admin.invite.title", { app: config.appName })} lead={invitation ? t("admin.invite.hint", { email: invitation.email }) : t("admin.invite.invalid")}>
      {invitation && <InviteForm token={token} email={invitation.email} />}
    </AuthShell>
  );
}
