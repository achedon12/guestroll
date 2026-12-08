import { AnalyticsSettings } from "@/components/admin/AnalyticsSettings";
import { AnonymousStatsSettings } from "@/components/admin/AnonymousStatsSettings";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { UpdatesCard } from "@/components/admin/UpdatesCard";
import { SupportButtons } from "@/components/support/SupportLinks";
import { supportLinks } from "@/lib/support";
import { analyticsForForm } from "@/lib/analytics/server";
import { statsForForm } from "@/lib/anonymousStats/server";
import { requireAdminPage } from "@/lib/auth/guard";
import { config } from "@/lib/config";
import { getLocale, getT } from "@/lib/i18n/server";
import { updatesInfo } from "@/lib/updatesInfo";
import pkg from "../../../../../../package.json";

export default async function SystemSettingsPage() {
  await requireAdminPage({ owner: true });
  const t = await getT();
  const rows: [string, string][] = [
    [t("admin.about.version"), pkg.version],
    [t("admin.about.language"), config.locale],
    [t("admin.about.storage"), config.storage.driver === "s3" ? `S3 (${config.storage.s3.bucket})` : t("admin.about.localStorage")],
    [t("admin.about.maxUpload"), `${config.maxUploadBytes / 1024 / 1024} MB`],
    [t("admin.about.publicUrl"), config.publicUrl || "—"],
    [t("admin.about.timeZone"), config.timeZone],
  ];
  const support = supportLinks(config.support);
  return (
    <>
      <UpdatesCard locale={await getLocale()} initial={await updatesInfo()} />
      <SettingsSection id="about" title={t("admin.settingsPage.about")} description={t("admin.about.lead")}>
        <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-6 gap-y-2.5 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-muted">{k}</dt>
              <dd className="truncate tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        <a href="https://github.com/achedon12/guestroll" className="inline-block text-sm text-accent underline-offset-2 hover:underline">
          github.com/achedon12/guestroll
        </a>
      </SettingsSection>
      {/* A public demo sends nothing out: no tracker to set up there. */}
      {!config.demo.enabled && <AnalyticsSettings initial={analyticsForForm()} />}
      {!config.demo.enabled && <AnonymousStatsSettings initial={statsForForm()} />}
      {support.length > 0 && (
        <SettingsSection id="support" title={t("home.support.footer")} description={t("admin.support.aboutBody")}>
          <SupportButtons links={support} labels={{ support: t("home.support.footer"), opens: t("home.support.opens") }} size="md" />
        </SettingsSection>
      )}
    </>
  );
}
