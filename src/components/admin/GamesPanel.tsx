"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route */
import { Grid3x3, MonitorPlay, RotateCcw, Trophy, Vote } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useCount } from "@/components/games/useCount";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useT } from "@/components/I18nProvider";
import { Badge, Button, buttonClass, Card, CardTitle, cn, Field, Input, SegmentedControl, Switch, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { GameName, GamesState, RankedLine } from "@/lib/games";
import { BINGO_SIZES, MAX_CANDIDATES, MIN_CANDIDATES, VOTE_SOURCES, type BingoSize, type GamesSettings, type VoteSource } from "@/lib/games/rules";
import type { PhotoDto } from "@/lib/photos";
import { useAction } from "./useAction";

const POLL_MS = 5_000;

/**
 * The games tab: each game on or off, the vote run from here (start, follow,
 * close), every game reset. The figures refresh every few seconds, like the
 * wall's, so the hosts follow a vote live from their phone.
 */
export function GamesPanel({ eventId, initial, hasPlaces }: { eventId: string; initial: GamesState; hasPlaces: boolean }) {
  const t = useT();
  const confirm = useConfirm();
  const [state, setState] = useState(initial);
  const { run, pending } = useAction();

  const refresh = useCallback(async () => {
    const next = await api<GamesState>(`/api/admin/events/${eventId}/games`).catch(() => null);
    if (next) setState(next);
  }, [eventId]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const apply = (res: { ok: boolean; value?: GamesState }) => {
    if (res.ok && res.value) setState(res.value);
    return res.ok;
  };

  const change = async (patch: Partial<Pick<GamesSettings, "leaderboard" | "leaderboardGuests" | "bingo" | "bingoSize" | "vote">>) =>
    apply(await run(() => api<GamesState>(`/api/admin/events/${eventId}/games`, { method: "PATCH", body: patch }), { success: t("common.saved") }));

  async function reset(game: GameName) {
    const ok = await confirm({ title: t(`games.admin.reset.${game}Title`), body: t(`games.admin.reset.${game}Body`), confirmLabel: t("games.admin.reset.confirm"), tone: "danger" });
    if (ok) apply(await run(() => api<GamesState>(`/api/admin/events/${eventId}/games/reset`, { method: "POST", body: { game } }), { success: t("games.admin.reset.done") }));
  }

  const s = state.settings;
  const cells = s.bingoSize * s.bingoSize;

  return (
    <div className="space-y-6">
      <Card className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-prose space-y-1">
          <CardTitle>{t("games.admin.title")}</CardTitle>
          <p className="text-sm text-ink-muted">{t("games.admin.intro")}</p>
        </div>
        <a href={`/admin/events/${eventId}/wall`} target="_blank" className={buttonClass("secondary")}>
          <MonitorPlay className="size-4" aria-hidden />
          {t("admin.share.wall")}
        </a>
      </Card>

      <Card className="space-y-5">
        <GameHeader icon={<Trophy className="size-5" aria-hidden />} title={t("games.admin.leaderboard.title")} on={s.leaderboard} />
        <Switch label={t("games.admin.leaderboard.toggle")} hint={t("games.admin.leaderboard.hint")} checked={s.leaderboard} disabled={pending} onChange={(v) => change({ leaderboard: v })} />
        <Switch label={t("games.admin.leaderboard.guests")} hint={t("games.admin.leaderboard.guestsHint")} checked={s.leaderboardGuests} disabled={pending || !s.leaderboard} onChange={(v) => change({ leaderboardGuests: v })} />
        {state.challenges === 0 && <p className="text-sm text-ink-muted">{t("games.admin.needChallenges")}</p>}
        {state.leaderboard && (
          <div className="grid gap-5 md:grid-cols-2">
            <Results title={t("games.leaderboard.guests")} lines={state.leaderboard.guests} empty={t("games.leaderboard.empty")} />
            {hasPlaces && <Results title={t("games.leaderboard.places")} lines={state.leaderboard.places} empty={t("games.leaderboard.empty")} />}
          </div>
        )}
        <p className="text-xs text-ink-muted">{t("games.admin.leaderboard.privacy")}</p>
        <ResetButton disabled={pending} onClick={() => reset("leaderboard")} />
      </Card>

      <Card className="space-y-5">
        <GameHeader icon={<Grid3x3 className="size-5" aria-hidden />} title={t("games.admin.bingo.title")} on={s.bingo} />
        <Switch label={t("games.admin.bingo.toggle")} hint={t("games.admin.bingo.hint")} checked={s.bingo} disabled={pending} onChange={(v) => change({ bingo: v })} />
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("games.admin.bingo.size")}</p>
          <SegmentedControl<`${BingoSize}`>
            composite
            fit
            name={t("games.admin.bingo.size")}
            value={`${s.bingoSize}`}
            options={BINGO_SIZES.map((n) => `${n}` as `${BingoSize}`)}
            onChange={(v) => change({ bingoSize: Number(v) as BingoSize })}
            label={(v) => t("games.admin.bingo.grid", { n: v })}
          />
        </div>
        {!state.bingoReady && <p className="rounded-lg bg-sunken px-4 py-3 text-sm">{t("games.admin.bingo.notEnough", { cells, n: state.challenges })}</p>}
        {state.bingos && (
          <div className="space-y-2">
            <h4 className="text-sm font-semibold">{t("games.admin.bingo.winners")}</h4>
            {state.bingos.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("games.admin.bingo.none")}</p>
            ) : (
              <ul role="list" className="flex flex-wrap gap-2">
                {state.bingos.map((b) => (
                  <li key={b.id}>
                    <Badge tone={b.name ? "ok" : "neutral"}>{b.name ?? t("games.wall.someone")}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <ResetButton disabled={pending} onClick={() => reset("bingo")} />
      </Card>

      <VoteCard eventId={eventId} state={state} pending={pending} run={run} apply={apply} onToggle={(v) => change({ vote: v })} onReset={() => reset("vote")} />
    </div>
  );
}

function GameHeader({ icon, title, on }: { icon: React.ReactNode; title: string; on: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <CardTitle as="h3" className="flex items-center gap-2">
        {icon}
        {title}
      </CardTitle>
      <Badge tone={on ? "ok" : "neutral"}>{on ? t("games.admin.on") : t("games.admin.off")}</Badge>
    </div>
  );
}

function ResetButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  const t = useT();
  return (
    <Button variant="ghost" size="sm" onClick={onClick} disabled={disabled}>
      <RotateCcw className="size-4" aria-hidden />
      {t("games.admin.reset.button")}
    </Button>
  );
}

function Results({ title, lines, empty }: { title: string; lines: RankedLine[]; empty: string }) {
  const count = useCount();
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold">{title}</h4>
      {lines.length === 0 ? (
        <p className="text-sm text-ink-muted">{empty}</p>
      ) : (
        <ol className="divide-y divide-line rounded-lg ring-1 ring-line">
          {lines.map((line, i) => (
            <li key={`${line.rank}-${i}`} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="w-5 shrink-0 text-right font-bold tabular-nums">{line.rank}</span>
              <span className="min-w-0 flex-1 truncate">{line.label}</span>
              <span className="shrink-0 text-ink-muted tabular-nums">{count("games.score", line.score)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

type Run = ReturnType<typeof useAction>["run"];

function VoteCard({
  eventId,
  state,
  pending,
  run,
  apply,
  onToggle,
  onReset,
}: {
  eventId: string;
  state: GamesState;
  pending: boolean;
  run: Run;
  apply: (res: { ok: boolean; value?: GamesState }) => boolean;
  onToggle: (on: boolean) => void;
  onReset: () => void;
}) {
  const t = useT();
  const count = useCount();
  const confirm = useConfirm();
  const [source, setSource] = useState<VoteSource>("favorites");
  const [size, setSize] = useState(6);
  const [picked, setPicked] = useState<string[]>([]);
  const vote = state.vote;
  const open = vote?.status === "open";

  async function start() {
    const body = source === "manual" ? { source, photoIds: picked } : { source, count: size };
    const ok = apply(await run(() => api<GamesState>(`/api/admin/events/${eventId}/games/vote`, { method: "POST", body }), { success: t("games.admin.vote.started") }));
    if (ok) setPicked([]);
  }

  async function close() {
    const yes = await confirm({ title: t("games.admin.vote.closeTitle"), body: t("games.admin.vote.closeBody"), confirmLabel: t("games.admin.vote.close") });
    if (yes) apply(await run(() => api<GamesState>(`/api/admin/events/${eventId}/games/vote`, { method: "PATCH", body: { status: "closed" } }), { success: t("games.admin.vote.closed") }));
  }

  return (
    <Card className="space-y-5">
      <GameHeader icon={<Vote className="size-5" aria-hidden />} title={t("games.admin.vote.title")} on={state.settings.vote} />
      <Switch label={t("games.admin.vote.toggle")} hint={t("games.admin.vote.hint")} checked={state.settings.vote} disabled={pending} onChange={onToggle} />

      {state.settings.vote && vote && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="flex items-center gap-2 text-sm font-semibold">
              {open ? t("games.admin.vote.live") : t("games.admin.vote.final")}
              <Badge tone={open ? "ok" : "neutral"}>{count("games.voteTotal", vote.total)}</Badge>
            </h4>
            {open && (
              <Button onClick={close} disabled={pending}>
                {t("games.admin.vote.close")}
              </Button>
            )}
          </div>
          {!open && vote.winner && (
            <p className="flex items-center gap-2 text-sm font-medium">
              <Trophy className="size-4 shrink-0" aria-hidden />
              {t("games.admin.vote.winner")}
            </p>
          )}
          {!open && !vote.winner && <p className="text-sm text-ink-muted">{t("games.admin.vote.noWinner")}</p>}
          <ul role="list" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {vote.candidates.map((c) => {
              const share = vote.total > 0 ? Math.round((c.votes / vote.total) * 100) : 0;
              return (
                <li key={c.photoId} className={cn("overflow-hidden rounded-lg bg-sunken ring-1 ring-line", vote.winner === c.photoId && "ring-4 ring-accent")}>
                  <img src={mediaUrl(c.photoId, "thumb")} alt={c.guestName ? t("admin.wall.by", { name: c.guestName }) : ""} className="aspect-square w-full object-cover" />
                  <div className="space-y-1.5 p-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-line">
                      <div className="h-full rounded-full bg-ink" style={{ width: `${share}%` }} />
                    </div>
                    <p className="flex justify-between text-xs tabular-nums">
                      <span className="font-semibold">{count("games.votes", c.votes)}</span>
                      <span className="text-ink-muted">{share}%</span>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {state.settings.vote && !open && (
        <div className="space-y-4 rounded-lg bg-sunken p-4">
          <h4 className="text-sm font-semibold">{vote ? t("games.admin.vote.again") : t("games.admin.vote.start")}</h4>
          <SegmentedControl composite fit name={t("games.admin.vote.source")} value={source} options={VOTE_SOURCES} onChange={setSource} label={(v) => t(`games.admin.vote.sources.${v}`)} />
          <p className="text-xs text-ink-muted">{t(`games.admin.vote.sourceHints.${source}`)}</p>
          {source === "manual" ? (
            <ManualPicker eventId={eventId} picked={picked} onChange={setPicked} />
          ) : (
            <Field label={t("games.admin.vote.count")}>
              {(field) => (
                <Input {...field} type="number" min={MIN_CANDIDATES} max={MAX_CANDIDATES} value={size} onChange={(e) => setSize(Math.min(Math.max(Number(e.target.value) || MIN_CANDIDATES, MIN_CANDIDATES), MAX_CANDIDATES))} className="w-28" />
              )}
            </Field>
          )}
          <Button onClick={start} disabled={pending || (source === "manual" && picked.length < MIN_CANDIDATES)}>
            <Vote className="size-4" aria-hidden />
            {t("games.admin.vote.launch")}
          </Button>
        </div>
      )}

      {vote && <ResetButton disabled={pending} onClick={onReset} />}
    </Card>
  );
}

/** The latest published photos (not videos: the vote shows stills), to pick up to MAX_CANDIDATES. */
function ManualPicker({ eventId, picked, onChange }: { eventId: string; picked: string[]; onChange: (ids: string[]) => void }) {
  const t = useT();
  const [photos, setPhotos] = useState<PhotoDto[] | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ photos: PhotoDto[] }>(`/api/admin/events/${eventId}/photos?status=visible`)
      .then((page) => alive && setPhotos(page.photos.filter((p) => !p.video)))
      .catch(() => alive && setPhotos([]));
    return () => {
      alive = false;
    };
  }, [eventId]);

  if (photos === null) return <p className="text-sm text-ink-muted">{t("common.loading")}</p>;
  if (photos.length === 0) return <p className="text-sm text-ink-muted">{t("games.admin.vote.noPhotos")}</p>;
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((p) => p !== id) : picked.length < MAX_CANDIDATES ? [...picked, id] : picked);
  return (
    <div className="space-y-2">
      <p className="text-sm" aria-live="polite">
        {t("games.admin.vote.picked", { n: picked.length, max: MAX_CANDIDATES })}
      </p>
      <ul role="list" className="grid max-h-96 grid-cols-3 gap-2 overflow-y-auto p-1 sm:grid-cols-5 lg:grid-cols-8">
        {photos.map((p) => {
          const on = picked.includes(p.id);
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={on}
                aria-label={p.guestName ? t("admin.wall.by", { name: p.guestName }) : t("games.admin.vote.pick")}
                onClick={() => toggle(p.id)}
                className={cn("relative block aspect-square w-full overflow-hidden rounded-md ring-1 ring-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink", on && "ring-4 ring-accent")}
              >
                <img src={mediaUrl(p.id, "thumb")} alt="" className="size-full object-cover" />
                {on && (
                  <span className="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-accent text-xs font-bold text-accent-ink ring-1 ring-line">
                    {picked.indexOf(p.id) + 1}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
