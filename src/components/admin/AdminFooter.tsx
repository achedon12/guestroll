import { SupportTextLinks } from "@/components/support/SupportLinks";
import type { Translate } from "@/lib/i18n/translate";
import type { SupportLink } from "@/lib/support";

/** Where focus goes once the support card is answered: the links stay here. */
export const ADMIN_FOOTER_ID = "admin-footer";

/**
 * The admin's footer: one quiet line under every page of the panel, for
 * owners and organizers alike, with the links to support the project. Not on
 * the live wall, the poster or the sign-in page (outside the panel), never on
 * a guest page. Nothing at all when the instance turned support links off.
 */
export function AdminFooter({ links, t }: { links: SupportLink[]; t: Translate }) {
  if (links.length === 0) return null;
  return (
    <footer id={ADMIN_FOOTER_ID} tabIndex={-1} className="border-t border-line bg-surface outline-none">
      <div className="mx-auto flex max-w-6xl flex-col gap-x-4 gap-y-1 px-4 py-6 sm:px-8 text-sm text-ink-muted sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <span>{t("admin.support.footer")}</span>
        <SupportTextLinks links={links} labels={{ support: t("home.support.footer"), opens: t("home.support.opens") }} />
      </div>
    </footer>
  );
}
