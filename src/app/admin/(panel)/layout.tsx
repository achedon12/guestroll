import { AdminFooter } from "@/components/admin/AdminFooter";
import { AdminNav } from "@/components/admin/AdminNav";
import { AdminProviders } from "@/components/admin/AdminProviders";
import { UpdateBanner } from "@/components/admin/UpdateBanner";
import { availableUpdate } from "@/lib/updates";
import { requireAdminPage } from "@/lib/auth/guard";
import { config } from "@/lib/config";
import { getLocale, getT } from "@/lib/i18n/server";
import { supportLinks } from "@/lib/support";
import { getTheme } from "@/lib/theme/server";

export const dynamic = "force-dynamic";

// Layouts and pages render in parallel: this check guards the nav only.
// Every page under (panel) runs `requireAdminPage()` itself before reading data.
export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdminPage();
  const update = availableUpdate();
  return (
    <AdminProviders>
      {/* The footer sits at the bottom of the screen on a short page, under the content on a long one. */}
      <div className="flex min-h-dvh flex-col">
        <AdminNav appName={config.appName} locale={await getLocale()} theme={await getTheme()} account={{ name: admin.name || admin.username, role: admin.role }} />
        {admin.role === "owner" && update && <UpdateBanner version={update.version} />}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
        <AdminFooter links={supportLinks(config.support)} t={await getT()} />
      </div>
    </AdminProviders>
  );
}
