"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route */
import { Check, Clock, Grid3x3, Trophy, Vote } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useT } from "@/components/I18nProvider";
import { Button, cn } from "@/components/ui";
import type { GuestBingo, GuestGamesState, RankedLine } from "@/lib/games";
import { errorText } from "@/lib/i18n/errors";
import { useCount } from "./useCount";

const POLL_MS = 20_000;
const voteKey = (voteId: string) => `guestroll:vote:${voteId}`;
const bingoKey = (slug: string) => `guestroll:bingo:${slug}`;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/**
 * The live games on the guest's page: the vote, their bingo grid, the
 * leaderboard. Loaded on demand (the page imports it only when a game is on)
 * and refreshed now and then, and after each photo the guest sends.
 */
export function GamesCard({ slug, refresh, named }: { slug: string; refresh: number; named: boolean }) {
  const [state, setState] = useState<GuestGamesState | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/e/${slug}/games`).catch(() => null);
    if (res?.ok) setState((await res.json()) as GuestGamesState);
  }, [slug]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load, then a poll
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load, refresh]);

  if (!state || (!state.vote && !state.bingo && !state.leaderboard)) return null;
  return (
    <div className="space-y-9">
      {state.vote && <VoteSection slug={slug} vote={state.vote} onVoted={load} />}
      {state.bingo && <BingoSection slug={slug} bingo={state.bingo} />}
      {state.leaderboard && <LeaderboardSection board={state.leaderboard} named={named} />}
    </div>
  );
}

function SectionTitle({ id, icon, title, hint }: { id: string; icon: React.ReactNode; title: string; hint?: string }) {
  return (
    <div className="space-y-1">
      <h2 id={id} className="flex items-center gap-2 text-xl font-bold tracking-tight">
        {icon}
        {title}
      </h2>
      {hint && <p className="text-sm text-ink-muted">{hint}</p>}
    </div>
  );
}

function VoteSection({ slug, vote, onVoted }: { slug: string; vote: NonNullable<GuestGamesState["vote"]>; onVoted: () => void }) {
  const t = useT();
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Only this phone knows what it chose: the server keeps who voted apart from what.
  const [mine, setMine] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setMine(stored(voteKey(vote.id)));
  }, [vote.id]);

  if (vote.status === "closed") {
    return (
      <section className="space-y-4" aria-labelledby="vote-title">
        <SectionTitle id="vote-title" icon={<Trophy className="size-5 shrink-0" aria-hidden />} title={t("games.vote.winnerTitle")} hint={t("games.vote.winnerHint")} />
        <img src={mediaUrl(vote.winner, "display")} alt={t("games.vote.winnerAlt")} className="w-full rounded-xl bg-sunken ring-1 ring-line" />
      </section>
    );
  }

  async function send() {
    if (!picked) return;
    setBusy(true);
    setError(undefined);
    const res = await fetch(`/api/e/${slug}/games/vote`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photoId: picked }) }).catch(() => null);
    const data = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : { error: "offline" };
    if (res?.ok) {
      store(voteKey(vote.id), picked);
      setMine(picked);
      onVoted();
    } else if (data.error === "already_voted" || data.error === "vote_closed") onVoted();
    else setError(errorText(t, data.error));
    setBusy(false);
  }

  if (vote.voted) {
    return (
      <section className="space-y-4" aria-labelledby="vote-title">
        <SectionTitle id="vote-title" icon={<Vote className="size-5 shrink-0" aria-hidden />} title={t("games.vote.title")} />
        <div role="status" className="flex items-center gap-4 rounded-xl bg-surface p-4 ring-1 ring-line">
          {mine && vote.candidates.includes(mine) && <img src={mediaUrl(mine, "thumb")} alt="" className="size-16 shrink-0 rounded-lg object-cover" />}
          <p className="text-sm">
            <span className="block font-semibold">{t("games.vote.thanks")}</span>
            <span className="text-ink-muted">{t("games.vote.thanksHint")}</span>
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4" aria-labelledby="vote-title">
      <SectionTitle id="vote-title" icon={<Vote className="size-5 shrink-0" aria-hidden />} title={t("games.vote.title")} hint={t("games.vote.hint")} />
      <ul role="list" className="grid grid-cols-2 gap-3">
        {vote.candidates.map((id, i) => (
          <li key={id}>
            <button
              type="button"
              aria-pressed={picked === id}
              aria-label={t("games.vote.photo", { n: i + 1 })}
              onClick={() => setPicked(id)}
              className={cn(
                "relative block aspect-square w-full overflow-hidden rounded-xl bg-sunken ring-1 ring-line transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                picked === id && "ring-4 ring-accent",
              )}
            >
              <img src={mediaUrl(id, "thumb")} alt="" className="size-full object-cover" />
              <span className="absolute top-2 left-2 grid size-7 place-items-center rounded-full bg-black/65 text-sm font-bold text-white tabular-nums">{i + 1}</span>
              {picked === id && (
                <span className="absolute right-2 bottom-2 grid size-8 place-items-center rounded-full bg-accent text-accent-ink ring-1 ring-line">
                  <Check className="size-5" aria-hidden />
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <Button size="lg" className="w-full" disabled={!picked} loading={busy} onClick={send}>
        {t("games.vote.submit")}
      </Button>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

function BingoSection({ slug, bingo }: { slug: string; bingo: GuestBingo }) {
  const t = useT();
  const count = useCount();
  const done = bingo.cells.filter((c) => c.state === "done").length;
  const inLine = new Set(bingo.lines.flat());
  // The animation plays once per new line, not on every visit.
  const [celebrate, setCelebrate] = useState(false);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const before = seen.current ?? Number(stored(bingoKey(slug)) ?? 0);
    seen.current = bingo.lines.length;
    store(bingoKey(slug), String(bingo.lines.length));
    setCelebrate(bingo.lines.length > before);
  }, [slug, bingo.lines.length]);

  return (
    <section className="space-y-4" aria-labelledby="bingo-title">
      <SectionTitle id="bingo-title" icon={<Grid3x3 className="size-5 shrink-0" aria-hidden />} title={t("games.bingo.title")} hint={t("games.bingo.hint")} />
      {bingo.lines.length > 0 && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-accent px-4 py-3 font-bold text-accent-ink ring-1 ring-line ring-inset">
          <Trophy className="size-5 shrink-0" aria-hidden />
          {t("games.bingo.won")}
        </p>
      )}
      <ol role="list" aria-label={t("games.bingo.progress", { done, total: bingo.cells.length })} className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${bingo.size}, minmax(0, 1fr))` }}>
        {bingo.cells.map((cell, i) => {
          const state = t(`games.bingo.${cell.state}`);
          return (
            <li
              key={i}
              aria-label={`${cell.label}: ${state}`}
              style={celebrate && inLine.has(i) ? { animationDelay: `${(i % bingo.size) * 80}ms` } : undefined}
              className={cn(
                "relative flex aspect-square min-w-0 flex-col items-center justify-center gap-1 rounded-lg p-1.5 text-center leading-tight",
                bingo.size === 4 ? "text-[11px]" : "text-xs",
                cell.state === "done" && "bg-accent font-semibold text-accent-ink ring-1 ring-line ring-inset",
                cell.state === "pending" && "border-2 border-dashed border-line-2 bg-surface text-ink",
                cell.state === "empty" && "bg-surface text-ink ring-1 ring-line",
                inLine.has(i) && "ring-2 ring-ink",
                celebrate && inLine.has(i) && "bingo-cell",
              )}
            >
              <span aria-hidden className="line-clamp-4 [overflow-wrap:anywhere]">
                {cell.label}
              </span>
              {cell.state === "done" && <Check aria-hidden className="size-3.5 shrink-0" />}
              {cell.state === "pending" && <Clock aria-hidden className="size-3.5 shrink-0 text-ink-muted" />}
            </li>
          );
        })}
      </ol>
      <p className="text-sm text-ink-muted">
        {count("games.bingoDone", done)}
        {bingo.cells.some((c) => c.state === "pending") && ` · ${t("games.bingo.legend")}`}
      </p>
    </section>
  );
}

function LeaderboardSection({ board, named }: { board: NonNullable<GuestGamesState["leaderboard"]>; named: boolean }) {
  const t = useT();
  const count = useCount();
  return (
    <section className="space-y-4" aria-labelledby="leaderboard-title">
      <SectionTitle id="leaderboard-title" icon={<Trophy className="size-5 shrink-0" aria-hidden />} title={t("games.leaderboard.title")} hint={named ? t("games.leaderboard.hint") : t("games.leaderboard.hintAnonymous")} />
      <p className="text-sm font-medium">{t("games.leaderboard.you", { score: count("games.score", board.score) })}</p>
      {board.guests.length === 0 && board.places.length === 0 ? (
        <p className="text-sm text-ink-muted">{t("games.leaderboard.empty")}</p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          {board.guests.length > 0 && <Lines title={t("games.leaderboard.guests")} lines={board.guests} />}
          {board.places.length > 0 && <Lines title={t("games.leaderboard.places")} lines={board.places} />}
        </div>
      )}
    </section>
  );
}

function Lines({ title, lines }: { title: string; lines: RankedLine[] }) {
  const t = useT();
  const count = useCount();
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-ink-muted">{title}</h3>
      <ol className="divide-y divide-line rounded-xl bg-surface ring-1 ring-line">
        {lines.map((line, i) => (
          <li key={`${line.rank}-${i}`} className={cn("flex min-h-11 items-center gap-3 px-4 py-2 text-sm", line.you && "font-semibold")}>
            <span className="w-5 shrink-0 text-right font-bold tabular-nums">{line.rank}</span>
            <span className="min-w-0 flex-1 truncate">
              {line.label}
              {line.you && <span className="ml-1.5 text-ink-muted">{t("games.leaderboard.youTag")}</span>}
            </span>
            <span className="shrink-0 text-ink-muted tabular-nums">{count("games.score", line.score)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
