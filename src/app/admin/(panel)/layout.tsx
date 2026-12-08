import { AddEmailPrompt } from "@/components/admin/AddEmailPrompt";
import { AdminFooter } from "@/components/admin/AdminFooter";
import { getAccount, toAccountDto } from "@/lib/accounts";
import { emailModeFor } from "@/lib/emailMode";
import { AdminNav } from "@/components/admin/AdminNav";
import { AdminProviders } from "@/components/admin/AdminProviders";
import { Brand } from "@/components/Brand";
import { LanguagePicker } from "@/components/LanguagePicker";
import { ThemeToggle } from "@/components/ThemeToggle";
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
  const t = await getT();
  const name = admin.name || admin.username;
  return (
    // data-admin: the admin's touch sizes (globals.css), the confirmation dialog included.
    <div data-admin>
      <AdminProviders>
        {/* The footer sits at the bottom of the screen on a short page, under the content on a long one. */}
        <div className="flex min-h-dvh flex-col">
          <AdminNav
            appName={config.appName}
            brand={<Brand name={config.appName} compact />}
            tools={
              <>
                <LanguagePicker current={await getLocale()} />
                <ThemeToggle initial={await getTheme()} />
              </>
            }
            account={
              <span className="ml-2 hidden max-w-44 shrink-0 items-center gap-2 text-sm text-ink-soft xl:flex" title={t(`admin.accounts.roles.${admin.role}`)}>
                {/* The account's initial beside its name: the first letter, whatever the script. */}
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-bold text-accent-ink ring-1 ring-line ring-inset">
                  {[...name.trim()][0]?.toLocaleUpperCase() ?? "?"}
                </span>
                <span className="truncate">{name}</span>
              </span>
            }
          />
          {admin.role === "owner" && update && <UpdateBanner version={update.version} />}
          {/* An account made before sign-in moved to the email: asked for one until it has it. */}
          {!admin.email && !config.demo.enabled && <AddEmailPrompt username={admin.username} {...addEmailProps(admin.id, admin.role)} />}
          {/* The whole width, on the bar's gutters (globals.css): each page keeps a measure where reading needs one. */}
          <main className="w-full flex-1 px-(--admin-gutter) pt-6 pb-16 sm:pt-10">{children}</main>
          <AdminFooter links={supportLinks(config.support)} t={t} />
        </div>
      </AdminProviders>
    </div>
  );
}

function addEmailProps(id: string, role: "owner" | "organizer") {
  const account = toAccountDto(getAccount(id)!);
  return { passwordLogin: account.passwordLogin, emailMode: emailModeFor(role), pending: account.pendingEmail };
}
