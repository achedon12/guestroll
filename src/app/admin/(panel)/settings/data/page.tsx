import { BackupSettings } from "@/components/admin/BackupSettings";
import { CloudSettings } from "@/components/admin/CloudSettings";
import { LibrarySettings } from "@/components/admin/LibrarySettings";
import { requireAdminPage } from "@/lib/auth/guard";
import { backupInfo } from "@/lib/backupInfo";
import { activeDestination, googleDriveForForm } from "@/lib/cloud/destination";
import { cloudSettingsForForm } from "@/lib/cloud/settings";
import { config } from "@/lib/config";
import { librarySettingsForForm } from "@/lib/library/settings";
import { getLocale } from "@/lib/i18n/server";

export default async function DataSettingsPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  await requireAdminPage({ owner: true });
  const { google } = await searchParams;
  // Read here, rendered at once: the panels used to fetch the same after loading.
  // The storage isn't walked for the page (an estimate from the database).
  const [locale, backup] = await Promise.all([getLocale(), backupInfo({ walk: false })]);
  return (
    <>
      <BackupSettings locale={locale} initial={backup} />
      {/* A public demo never shows or keeps cloud credentials (the API refuses them too). */}
      {config.demo.enabled ? (
        <CloudSettings initial={null} google={null} destination={null} />
      ) : (
        <CloudSettings initial={cloudSettingsForForm()} google={googleDriveForForm()} destination={activeDestination()} googleResult={google} />
      )}
      {!config.demo.enabled && <LibrarySettings initial={librarySettingsForForm()} />}
    </>
  );
}
