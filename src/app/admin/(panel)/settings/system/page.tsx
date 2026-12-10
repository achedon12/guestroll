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
import { pluralSuffix } from "@/lib/i18n/plural";
import { updatesInfo } from "@/lib/updatesInfo";
import pkg from "../../../../../../package.json";

export default async function SystemSettingsPage() {
  await requireAdminPage({ owner: true });
  const [t, locale] = await Promise.all([getT(), getLocale()]);
  const faces = config.faceSearch;
  const rows: [string, string][] = [
    [t("admin.about.version"), pkg.version],
    [t("admin.about.language"), config.locale],
    [t("admin.about.storage"), config.storage.driver === "s3" ? `S3 (${config.storage.s3.bucket})` : t("admin.about.localStorage")],
    [t("admin.about.maxUpload"), `${config.maxUploadBytes / 1024 / 1024} MB`],
    [t("admin.about.publicUrl"), config.publicUrl || "—"],
    [t("admin.about.timeZone"), config.timeZone],
    [t("faces.admin.instance"), faces.enabled ? t(`faces.admin.instanceOn${pluralSuffix(locale, faces.keepDays)}`, { n: faces.keepDays }) : t("faces.admin.instanceDisabled")],
  ];
  const support = supportLinks(config.support);
  return (
    <>
      <UpdatesCard locale={locale} initial={await updatesInfo()} />
      <SettingsSection id="about" title={t("admin.settingsPage.about")} description={t("admin.about.lead")}>
        <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-6 gap-y-2.5 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-muted">{k}</dt>
              <dd className="min-w-0 tabular-nums [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
        {!config.publicUrl && (
          <p role="status" className="rounded-lg border border-accent bg-accent/15 px-3 py-2 text-sm text-ink">
            {t("admin.about.publicUrlMissing")}
          </p>
        )}
        <a href="https://github.com/achedon12/guestroll" className="inline-block text-sm text-accent underline-offset-2 hover:underline">
          github.com/achedon12/guestroll
        </a>
      </SettingsSection>
      {/* A public demo sends nothing out: no tracker to set up there (its operator may set one with ANALYTICS_*). */}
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
