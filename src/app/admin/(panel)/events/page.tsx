import { Plus, SearchX } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { EventList } from "@/components/admin/EventList";
import { EventSearch } from "@/components/admin/EventSearch";
import { PageHeader } from "@/components/admin/PageHeader";
import { Pagination } from "@/components/admin/Pagination";
import { buttonClass } from "@/components/ui";
import { EmptyPanel } from "@/components/admin/EmptyPanel";
import { EVENTS_PER_PAGE, pageEvents } from "@/lib/events";
import { getLocale, getT } from "@/lib/i18n/server";
import { requireAdminPage } from "@/lib/auth/guard";

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ page?: string; q?: string; sort?: string }> }) {
  const admin = await requireAdminPage();
  const t = await getT();
  const { page, q, sort: rawSort } = await searchParams;
  const sort = rawSort === "storage" ? rawSort : undefined;
  const query = q?.slice(0, 100);
  const result = pageEvents(admin.scope, { page: Number(page) || 1, q: query, sort });
  const href = (n: number, by = sort) => {
    const p = new URLSearchParams();
    if (query) p.set("q", query);
    if (by) p.set("sort", by);
    if (n > 1) p.set("page", String(n));
    const s = p.toString();
    return s ? `/admin/events?${s}` : "/admin/events";
  };
  const newEvent = admin.role === "owner" && (
    <Link href="/admin/events/new" className={buttonClass()}>
      <Plus className="size-4" aria-hidden />
      {t("admin.newEvent")}
    </Link>
  );
  return (
    <>
      <PageHeader title={t("admin.events")} actions={newEvent} />
      <div className="space-y-4">
        {(result.total > EVENTS_PER_PAGE || query) && (
          <Suspense>
            <EventSearch />
          </Suspense>
        )}
        {query && result.total === 0 ? (
          <EmptyPanel icon={SearchX}>{t("admin.eventList.noMatch", { q: query })}</EmptyPanel>
        ) : (
          <EventList t={t} events={result.events} locale={await getLocale()} emptyHint={admin.role === "owner" ? undefined : t("admin.accounts.organizerEmpty")} emptyAction={newEvent} storageSort={{ active: sort === "storage", href: href(1, sort ? "" : "storage") }} />
        )}
        <Pagination t={t} page={result.page} pageCount={result.pageCount} total={result.total} perPage={EVENTS_PER_PAGE} href={(n) => href(n)} />
      </div>
    </>
  );
}
