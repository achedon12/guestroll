import { Plus } from "lucide-react";
import Link from "next/link";
import { EventList } from "@/components/admin/EventList";
import { NeedsAttention } from "@/components/admin/NeedsAttention";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatsPanel } from "@/components/admin/StatsPanel";
import { SupportCard } from "@/components/support/SupportCard";
import { buttonClass } from "@/components/ui";
import { config } from "@/lib/config";
import { latestVisiblePhotos } from "@/lib/covers";
import { needsAttention, pageEvents } from "@/lib/events";
import { countVisibleByEvent } from "@/lib/photos";
import { supportLinks } from "@/lib/support";
import { supportCardMoment } from "@/lib/supportPrompt";
import { getLocale, getT } from "@/lib/i18n/server";
import { getStats } from "@/lib/stats";
import { requireAdminPage } from "@/lib/auth/guard";

const RECENT = 5;

export default async function DashboardPage() {
  const admin = await requireAdminPage();
  const [t, locale] = await Promise.all([getT(), getLocale()]);
  const recent = pageEvents(admin.scope, { perPage: RECENT });
  const attention = needsAttention(admin.scope);
  const firstPending = attention.find((item) => item.pending > 0);
  const stats = getStats(admin.scope);
  const support = supportLinks(config.support);
  const covers = Object.fromEntries(latestVisiblePhotos(recent.events.map((e) => e.id)));
  const visible = countVisibleByEvent(recent.events.filter((e) => e.endedAt !== null).map((e) => e.id));
  const supportMoment = supportCardMoment({ enabled: support.length > 0, role: admin.role, demo: config.demo.enabled }, "dashboard", {
    events: recent.events.map((e) => ({ ended: e.endedAt !== null, visiblePhotos: visible.get(e.id) ?? 0 })),
    // Every pending photo of the scope, ended events included: "Needs attention" leaves those out.
    pending: stats.totals.pending,
    busy: attention.length > 0,
  });
  const newEvent = admin.role === "owner" && (
    <Link href="/admin/events/new" className={buttonClass()}>
      <Plus className="size-4" aria-hidden />
      {t("admin.newEvent")}
    </Link>
  );
  return (
    <>
      <PageHeader title={t("admin.dashboard")} actions={newEvent} />
      {/* What to do first, then the events; the figures follow (first on a wide screen, where everything fits). */}
      <div className="flex flex-col gap-10">
        <NeedsAttention items={attention} t={t} locale={locale} />
        <section className="order-2 space-y-4 lg:order-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-2xl">{t("admin.events")}</h2>
            {recent.total > RECENT && (
              <Link href="/admin/events" className="inline-flex min-h-11 items-center text-sm font-semibold text-ink-soft underline decoration-accent decoration-2 underline-offset-4 hover:text-ink hover:decoration-ink sm:min-h-0">
                {t("admin.eventList.seeAll", { n: recent.total })}
              </Link>
            )}
          </div>
          <EventList t={t} layout="cards" covers={covers} events={recent.events} locale={locale} emptyHint={admin.role === "owner" ? undefined : t("admin.accounts.organizerEmpty")} emptyAction={newEvent} />
        </section>
        <div className="order-3 lg:order-2">
          <StatsPanel stats={stats} locale={locale} links={firstPending ? { pending: `/admin/events/${firstPending.id}?tab=photos` } : undefined} />
        </div>
        {/* Last, so nothing moves when it appears: see lib/supportPrompt.ts for when. */}
        {supportMoment && <SupportCard links={support} moment={supportMoment} className="order-4" />}
      </div>
    </>
  );
}
