"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route */
import { Grid3x3, Trophy, Vote } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useCount } from "@/components/games/useCount";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import type { BingoNotice, GamesState, RankedLine } from "@/lib/games";
import type { GamesSettings } from "@/lib/games/rules";

const POLL_MS = 5_000;
const BANNER_MS = 8_000;

const bingoKey = (b: BingoNotice) => b.id;

export type GamePanel = "vote" | "winner" | "leaderboard" | "bingos";

/** Whether the wall has any game to follow: only then does it poll for them. */
export const gamesOn = (s: GamesSettings) => s.leaderboard || s.bingo || s.vote;

/** The panels with something to show, in the order they take turns. */
export function gamePanels(state: GamesState | null): GamePanel[] {
  if (!state) return [];
  const out: GamePanel[] = [];
  if (state.vote?.status === "open" && state.vote.candidates.length > 0) out.push("vote");
  if (state.vote?.status === "closed" && state.vote.winner) out.push("winner");
  if (state.leaderboard && (state.leaderboard.guests.length > 0 || state.leaderboard.places.length > 0)) out.push("leaderboard");
  if (state.bingos && state.bingos.length > 0) out.push("bingos");
  return out;
}

/**
 * Polls the games like the wall polls photos (the same admin session, every
 * five seconds), only while a game is on. New bingos, after the first poll,
 * come out as banners, one at a time.
 */
export function useWallGames(eventId: string, active: boolean) {
  const [state, setState] = useState<GamesState | null>(null);
  const [banner, setBanner] = useState<BingoNotice | null>(null);
  const announced = useRef<Set<string> | null>(null);
  const queue = useRef<BingoNotice[]>([]);
  const shownAt = useRef(0);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    async function poll() {
      const res = await fetch(`/api/admin/events/${eventId}/games`).catch(() => null);
      if (!alive || !res?.ok) return;
      const next = (await res.json()) as GamesState;
      setState(next);
      const bingos = next.bingos ?? [];
      // The bingos made before the wall opened were announced already, or never will be.
      if (announced.current === null) announced.current = new Set(bingos.map(bingoKey));
      for (const b of [...bingos].reverse()) {
        if (announced.current.has(bingoKey(b))) continue;
        announced.current.add(bingoKey(b));
        queue.current.push(b);
      }
    }
    void poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [eventId, active]);

  // One banner at a time, each for a few seconds.
  useEffect(() => {
    const timer = setInterval(() => {
      setBanner((current) => {
        if (current && Date.now() - shownAt.current < BANNER_MS) return current;
        const next = queue.current.shift() ?? null;
        if (next) shownAt.current = Date.now();
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Turned off: the panels go at once, the last answer kept for when it comes back on.
  return { state: active ? state : null, banner };
}

/** A bingo, said at the top of the wall without stopping the photos. */
export function BingoBanner({ notice }: { notice: BingoNotice }) {
  const t = useT();
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-24 z-10 flex justify-center px-10">
      <p className="flex animate-[wall-in_700ms_ease-out] items-center gap-4 rounded-full bg-accent px-8 py-4 text-[clamp(1.5rem,3.5vh,2.75rem)] font-extrabold text-accent-ink shadow-2xl">
        <Grid3x3 className="size-[1.1em] shrink-0" aria-hidden />
        {notice.name ? t("games.wall.bingoBy", { name: notice.name }) : t("games.wall.bingoAnonymous")}
      </p>
    </div>
  );
}

/** One game panel, in the wall's main area for a slide. */
export function WallGamePanel({ panel, state }: { panel: GamePanel; state: GamesState }) {
  const t = useT();
  const count = useCount();

  if (panel === "vote" && state.vote) {
    const { candidates, total } = state.vote;
    const top = Math.max(0, ...candidates.map((c) => c.votes));
    const cols = candidates.length <= 4 ? candidates.length : candidates.length <= 6 ? 3 : candidates.length <= 8 ? 4 : 6;
    return (
      <section className="flex h-full animate-[wall-in_700ms_ease-out] flex-col gap-6">
        <PanelTitle icon={<Vote className="size-[1em]" aria-hidden />} title={t("games.wall.voteTitle")} aside={count("games.voteTotal", total)} />
        <p className="-mt-3 text-[clamp(1.1rem,2.4vh,1.8rem)] text-white/70">{t("games.wall.voteHint")}</p>
        <ul role="list" className="grid min-h-0 flex-1 gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {candidates.map((c, i) => {
            const share = total > 0 ? Math.round((c.votes / total) * 100) : 0;
            const leading = top > 0 && c.votes === top;
            return (
              <li key={c.photoId} className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl bg-white/5", leading && "ring-4 ring-accent")}>
                <div className="relative min-h-0 flex-1">
                  <img src={mediaUrl(c.photoId, "display")} alt="" className="absolute inset-0 size-full object-cover" />
                  <span className="absolute top-2 left-2 grid size-[clamp(2rem,4vh,3rem)] place-items-center rounded-full bg-black/70 text-[clamp(1rem,2vh,1.5rem)] font-bold tabular-nums">{i + 1}</span>
                </div>
                <div className="space-y-2 px-3 py-3">
                  <div className="h-[1.2vh] min-h-2 overflow-hidden rounded-full bg-white/15">
                    <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${share}%` }} />
                  </div>
                  <p className="flex justify-between text-[clamp(0.9rem,2vh,1.5rem)] font-semibold tabular-nums">
                    <span>{count("games.votes", c.votes)}</span>
                    <span className="text-white/70">{share}%</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  if (panel === "winner" && state.vote?.winner) {
    const winner = state.vote.candidates.find((c) => c.photoId === state.vote!.winner);
    return (
      <section className="relative grid h-full place-items-center">
        <img src={mediaUrl(state.vote.winner, "display")} alt="" className="absolute inset-0 size-full scale-110 object-cover opacity-25 blur-3xl" />
        <figure className="relative flex max-h-full animate-[wall-in_700ms_ease-out] flex-col items-center gap-4">
          <p className="flex items-center gap-3 rounded-full bg-accent px-6 py-2 text-[clamp(1.25rem,3vh,2.5rem)] font-extrabold text-accent-ink">
            <Trophy className="size-[1em]" aria-hidden />
            {t("games.wall.winnerTitle")}
          </p>
          <div className="flex flex-col bg-white p-[1.2vh] pb-0 shadow-2xl">
            <img src={mediaUrl(state.vote.winner, "display")} alt="" className="max-h-[calc(100dvh-20rem)] max-w-[80vw] object-contain" />
            <figcaption className="flex h-[7vh] min-h-12 items-center justify-center px-4 text-[clamp(1rem,2.4vh,1.75rem)] font-semibold text-[#1a1b1d]">
              {winner?.guestName ? t("admin.wall.by", { name: winner.guestName }) : count("games.votes", winner?.votes ?? 0)}
            </figcaption>
          </div>
        </figure>
      </section>
    );
  }

  if (panel === "leaderboard" && state.leaderboard) {
    const { guests, places } = state.leaderboard;
    return (
      <section className="flex h-full animate-[wall-in_700ms_ease-out] flex-col gap-6">
        <PanelTitle icon={<Trophy className="size-[1em]" aria-hidden />} title={t("games.wall.leaderboardTitle")} />
        <div className={cn("grid min-h-0 flex-1 gap-10", guests.length > 0 && places.length > 0 && "grid-cols-2")}>
          {guests.length > 0 && <Board title={t("games.leaderboard.guests")} lines={guests} />}
          {places.length > 0 && <Board title={t("games.leaderboard.places")} lines={places} />}
        </div>
      </section>
    );
  }

  if (panel === "bingos" && state.bingos) {
    return (
      <section className="flex h-full animate-[wall-in_700ms_ease-out] flex-col gap-6">
        <PanelTitle icon={<Grid3x3 className="size-[1em]" aria-hidden />} title={t("games.wall.bingosTitle")} aside={count("games.bingoCount", state.bingos.length)} />
        <ul role="list" className="flex flex-wrap content-start gap-4">
          {state.bingos.slice(0, 24).map((b) => (
            <li key={bingoKey(b)} className="rounded-full bg-white/10 px-6 py-3 text-[clamp(1.25rem,3vh,2.25rem)] font-semibold">
              {b.name ?? t("games.wall.someone")}
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return null;
}

function PanelTitle({ icon, title, aside }: { icon: React.ReactNode; title: string; aside?: string }) {
  return (
    <header className="flex items-baseline justify-between gap-6">
      <h2 className="flex items-center gap-4 text-[clamp(2rem,5vh,4rem)] leading-tight font-extrabold tracking-tight">
        <span className="text-accent">{icon}</span>
        {title}
      </h2>
      {aside && <p className="shrink-0 text-[clamp(1.1rem,2.6vh,2rem)] text-white/70 tabular-nums">{aside}</p>}
    </header>
  );
}

function Board({ title, lines }: { title: string; lines: RankedLine[] }) {
  const count = useCount();
  return (
    <div className="min-h-0 space-y-3">
      <h3 className="text-[clamp(1.1rem,2.6vh,2rem)] font-semibold text-white/70">{title}</h3>
      <ol className="space-y-2">
        {lines.slice(0, 8).map((line, i) => (
          <li key={`${line.rank}-${line.label}-${i}`} className={cn("flex items-center gap-5 rounded-xl px-5 py-[1.2vh] text-[clamp(1.25rem,3.2vh,2.5rem)]", line.rank === 1 ? "bg-accent text-accent-ink" : "bg-white/10")}>
            <span className="w-[2ch] shrink-0 text-right font-extrabold tabular-nums">{line.rank}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">{line.label}</span>
            <span className="shrink-0 font-bold tabular-nums">{count("games.score", line.score)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
