import { MailSettings } from "@/components/admin/MailSettings";
import { WebhookSettings } from "@/components/admin/WebhookSettings";
import { requireAdminPage } from "@/lib/auth/guard";
import { config } from "@/lib/config";
import { getLocale, getT } from "@/lib/i18n/server";
import { mailState } from "@/lib/mail/state";
import { recentDeliveries } from "@/lib/webhooks/queue";
import { listWebhooks, toWebhookDto } from "@/lib/webhooks/settings";

export default async function NotificationSettingsPage() {
  await requireAdminPage({ owner: true });
  const locale = await getLocale();
  // A public demo never shows mail or webhook credentials (their APIs refuse it too): it says why.
  if (config.demo.enabled) return <p className="rounded-lg bg-sunken p-3 text-sm text-ink-soft">{(await getT())("admin.settingsPage.demoNotifications")}</p>;
  // Read here and rendered at once, instead of two requests after the page loads.
  return (
    <>
      <MailSettings locale={locale} initial={mailState()} />
      <WebhookSettings locale={locale} initial={{ webhooks: listWebhooks().map(toWebhookDto), deliveries: recentDeliveries() }} />
    </>
  );
}
