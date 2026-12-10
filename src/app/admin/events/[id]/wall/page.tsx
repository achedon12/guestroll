import type { CSSProperties } from "react";
import { LiveWall } from "@/components/admin/LiveWall";
import { EventTheme } from "@/components/EventTheme";
import { requireEventAdminPage } from "@/lib/auth/guard";
import { eventUrl } from "@/lib/urls";
import { readChallenges } from "@/lib/challenges";
import { wallLook } from "@/lib/guestPage/look";
import { readGuestPage } from "@/lib/guestPage/style";
import { listSpots } from "@/lib/spots";
import { readWallStyle } from "@/lib/wall";
import { eventMomentRanges } from "@/lib/eventMoments";
import { readGames } from "@/lib/games/rules";

export const dynamic = "force-dynamic";

export default async function WallPage({ params }: { params: Promise<{ id: string }> }) {
  const { event } = await requireEventAdminPage((await params).id);
  // The hosts' own page carried over to the wall, when they asked for it: its title font, its picture.
  const look = wallLook(readGuestPage(event.guestPage), `/api/e/${event.slug}/page-image`);
  const image = look?.image;
  const wall = (
    <LiveWall
      eventId={event.id}
      eventName={event.name}
      joinUrl={await eventUrl(event.slug)}
      initialStyle={readWallStyle(event.wallStyle)}
      challenges={readChallenges(event.challenges)}
      initialCaptions={event.guestCaptions}
      places={listSpots(event.id).map(({ id, label }) => ({ id, label }))}
      moments={eventMomentRanges(event)}
      initialGames={readGames(event.games)}
      backdrop={
        image && (
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
            <picture>
              {image.sources.map((source) => (
                <source key={source.type} type={source.type} srcSet={source.srcSet} sizes="100vw" />
              ))}
              <img src={image.src} alt="" className="size-full object-cover" style={{ objectPosition: image.position }} />
            </picture>
            {/* Black, as opaque as white text needs on this picture (lib/guestPage/veil.ts). */}
            <div className="absolute inset-0 bg-black" style={{ opacity: image.veil }} />
          </div>
        )
      }
    />
  );
  return (
    <EventTheme color={event.accentColor}>
      {look ? (
        <div className={look.className} style={look.vars as CSSProperties}>
          {look.fontCss && <style>{look.fontCss}</style>}
          {wall}
        </div>
      ) : (
        wall
      )}
    </EventTheme>
  );
}
