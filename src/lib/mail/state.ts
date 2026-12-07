import "server-only";
import { outboxSummary } from "@/lib/mail/outbox";
import { adminEmailFromEnv, getAdminEmail, getAlertSettings, smtpSettingsForForm } from "@/lib/mail/settings";

/** The mail settings as the owner's form shows them (never the SMTP password): the page and `GET /api/admin/mail`. */
export function mailState() {
  return {
    smtp: smtpSettingsForForm(),
    adminEmail: getAdminEmail(),
    adminEmailFromEnv: adminEmailFromEnv(),
    alerts: getAlertSettings(),
    outbox: outboxSummary(),
  };
}
