/* eslint-disable @next/next/no-img-element -- the QR code is served behind admin auth */
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/admin/PrintButton";
import { EventTheme } from "@/components/EventTheme";
import { requireEventAdminPage } from "@/lib/auth/guard";
import type { EventRow } from "@/lib/db/schema";
import { getT } from "@/lib/i18n/server";
import { getSpot, listSpots } from "@/lib/spots";
import { eventUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ spot?: string }> };

/**
 * A4 table card, printed from the browser; the screen chrome is hidden in print.
 * `?spot=<id>`: that place's card, its name under the event's and its own code.
 * `?spot=all`: every place's card, one per page, in the hosts' order.
 */
export default async function PosterPage({ params, searchParams }: Props) {
  const [{ id }, { spot }] = await Promise.all([params, searchParams]);
  const { event } = await requireEventAdminPage(id);
  const t = await getT();
  const url = await eventUrl(event.slug);

  let places: ({ id: string; label: string } | null)[] = [null];
  if (spot === "all") places = listSpots(event.id);
  else if (spot !== undefined) {
    const one = getSpot(event.id, spot);
    if (!one) notFound();
    places = [one];
  }
  if (places.length === 0) notFound();

  return (
    <EventTheme color={event.accentColor} className="min-h-dvh bg-white text-neutral-900">
      <div className="flex justify-center p-4 print:hidden">
        <PrintButton />
      </div>
      <div className="space-y-8 print:space-y-0">
        {places.map((place) => (
          <PosterCard key={place?.id ?? "event"} event={event} url={url} place={place} scan={t("admin.poster.scan")} noApp={t("admin.poster.noApp")} />
        ))}
      </div>
    </EventTheme>
  );
}

function PosterCard({ event, url, place, scan, noApp }: { event: EventRow; url: string; place: { id: string; label: string } | null; scan: string; noApp: string }) {
  const qr = `/api/admin/events/${event.id}/qr?format=svg${place ? `&spot=${place.id}` : ""}`;
  // What the code holds, for a guest who types it: with the place, their photos are tagged too.
  const link = place ? `${url}?at=${place.id}` : url;
  return (
    // One card per printed page; the place's name on the event's color, so a table reads its own at a glance.
    <article className="mx-auto flex aspect-[210/297] w-full max-w-[210mm] break-after-page flex-col items-center justify-center gap-[5%] border-t-[18px] border-accent bg-white p-[8%] text-center text-[#1a1b1d] shadow-sm last:break-after-auto print:shadow-none">
      <div className="space-y-4">
        <h1 className="text-[clamp(2.5rem,9vw,4.5rem)] leading-[0.92] font-extrabold tracking-[-0.03em] text-balance [font-stretch:80%]">{event.name}</h1>
        {event.eventDate && <p className="text-xl font-semibold tabular-nums text-stamp">{event.eventDate}</p>}
        {place && <p className="inline-block rounded-2xl bg-accent px-[0.4em] py-[0.15em] text-[clamp(2rem,7vw,3.5rem)] leading-none font-extrabold tracking-tight text-balance text-accent-ink print:[print-color-adjust:exact]">{place.label}</p>}
      </div>
      <img src={qr} alt={place ? `${place.label}: ${link}` : link} className="w-full max-w-80" />
      <div className="space-y-2">
        <p className="text-[clamp(1.5rem,5vw,2.25rem)] font-bold tracking-tight text-balance">{scan}</p>
        <p className="text-neutral-500">{noApp}</p>
      </div>
      <p className="text-sm text-neutral-500">{link.replace(/^https?:\/\//, "")}</p>
    </article>
  );
}
