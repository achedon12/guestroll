import { AccountsPanel } from "@/components/admin/AccountsPanel";
import { InvitationsSection } from "@/components/admin/InvitationsSection";
import { requireAdminPage } from "@/lib/auth/guard";
import { listAccounts, toAccountDto } from "@/lib/accounts";
import { config } from "@/lib/config";
import { listEventNames } from "@/lib/events";
import { listPendingInvitations, toInvitationDto } from "@/lib/invitations";
import { getLocale } from "@/lib/i18n/server";

export default async function TeamSettingsPage() {
  const admin = await requireAdminPage({ owner: true });
  const [events, locale] = [listEventNames(admin.scope), await getLocale()];
  // A public demo lists no accounts or invitations (their APIs refuse it too).
  const demo = config.demo.enabled;
  return (
    <>
      <InvitationsSection events={events} locale={locale} initial={demo ? [] : listPendingInvitations().map(toInvitationDto)} />
      <AccountsPanel selfId={admin.id} events={events} locale={locale} initial={demo ? [] : listAccounts().map(toAccountDto)} />
    </>
  );
}
