// Shared by server and browser code: no env reads, no Node imports here.

/**
 * One part of the event's programme ("Ceremony", "Dinner"). `start` and `end`
 * are wall-clock times in the event's time zone, `YYYY-MM-DDTHH:mm`; without
 * an end, the moment lasts until the next one starts.
 */
export interface Moment {
  id: string;
  label: string;
  start: string;
  end: string | null;
}

/** A moment as instants (epoch ms): what photos are sorted with. `to` is exclusive. */
export interface MomentRange {
  id: string;
  label: string;
  from: number;
  to: number;
  /** The last moment, without an end of its own: `to` is only `OPEN_MOMENT_MS` after its start. */
  open?: boolean;
}

export const MAX_MOMENTS = 20;
export const MAX_MOMENT_LABEL = 40;
/**
 * How long the last moment lasts when the hosts gave it no end: long enough
 * for an evening that runs past midnight, short enough that photos sent the
 * next week don't all land in "Party".
 */
export const OPEN_MOMENT_MS = 12 * 3_600_000;
/** The filter's `?moment=` value for photos outside every moment. */
export const NO_MOMENT = "none";

const ID = /^[a-z0-9]{8}$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function newMomentId(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Whether this runtime knows the zone (`Europe/Paris`, `UTC`…). */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall clock of `instant` in `timeZone`, as if it were UTC: the zone's offset is that minus the instant. */
function wallClock(instant: number, timeZone: string): number {
  const p = Object.fromEntries(partsFormatter(timeZone).formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
}

/** `2026-06-20T15:00` as written, in `timeZone`, on the UTC clock (no zone at all). */
function parseLocal(local: string): number | null {
  const m = LOCAL.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  // 31 February rolls over into March: refused rather than moved.
  return new Date(t).getUTCDate() === d ? t : null;
}

/**
 * The instant a wall-clock time names in `timeZone`. A time skipped by a DST
 * change (02:30 the night clocks go forward) reads as the hour after; a time
 * that happens twice (the night they go back) as its first occurrence.
 */
export function zonedToInstant(local: string, timeZone: string): number | null {
  const wall = parseLocal(local);
  if (wall === null) return null;
  // Two passes settle it: the offset at a first guess, then at the instant it gives.
  const first = wall - (wallClock(wall, timeZone) - wall);
  const offset = wallClock(first, timeZone) - first;
  const second = wall - offset;
  if (wallClock(second, timeZone) === wall) {
    // The earlier of two matches, the night clocks go back.
    const earlier = second - 3_600_000;
    return wallClock(earlier, timeZone) === wall ? earlier : second;
  }
  // Skipped: one guess used the offset before the change, the other the one
  // after; the later is the time read past the change (02:30 reads 03:30).
  return Math.max(first, second);
}

/** `2026-06-20T15:00`: the wall clock of `instant` in `timeZone`. */
export function instantToLocal(instant: number, timeZone: string): string {
  return new Date(wallClock(instant, timeZone)).toISOString().slice(0, 16);
}

/** Reads the stored JSON; anything malformed reads as "no moments" rather than breaking a page. */
export function readMoments(json: string | null | undefined): Moment[] {
  try {
    const value = JSON.parse(json ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(
      (m): m is Moment => typeof m?.id === "string" && typeof m?.label === "string" && typeof m?.start === "string" && parseLocal(m.start) !== null && (m.end === null || (typeof m.end === "string" && parseLocal(m.end) !== null)),
    );
  } catch {
    return [];
  }
}

/** Earliest first; the stored order of two moments starting together. */
export function sortMoments(moments: Moment[]): Moment[] {
  return [...moments].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/**
 * Validates the programme the hosts send: `[{ id?, label, start, end? }]`.
 * Existing ids are kept, so a renamed moment keeps its filter links. An end
 * at or before the start is the next day's (`22:00` to `03:00`).
 */
export function parseMoments(value: unknown): { ok: true; value: Moment[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: "Expected a list" };
  if (value.length > MAX_MOMENTS) return { ok: false, error: `At most ${MAX_MOMENTS} moments` };
  const out: Moment[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const raw = (item ?? {}) as { id?: unknown; label?: unknown; start?: unknown; end?: unknown };
    const label = typeof raw.label === "string" ? raw.label.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
    if (!label) return { ok: false, error: "Every moment needs a name" };
    if (label.length > MAX_MOMENT_LABEL) return { ok: false, error: `At most ${MAX_MOMENT_LABEL} characters per name` };
    const start = typeof raw.start === "string" ? raw.start.slice(0, 16) : "";
    const startAt = parseLocal(start);
    if (startAt === null) return { ok: false, error: `Invalid start time for "${label}"` };
    let end: string | null = null;
    if (raw.end !== undefined && raw.end !== null && raw.end !== "") {
      // A time alone (`03:00`) is on the start's day, or the next one when it comes earlier.
      const text = typeof raw.end === "string" ? (/^\d{2}:\d{2}$/.test(raw.end) ? `${start.slice(0, 10)}T${raw.end}` : raw.end.slice(0, 16)) : "";
      let endAt = parseLocal(text);
      if (endAt === null) return { ok: false, error: `Invalid end time for "${label}"` };
      if (endAt <= startAt) endAt += 86_400_000;
      if (endAt - startAt > 7 * 86_400_000) return { ok: false, error: `"${label}" lasts more than a week` };
      end = new Date(endAt).toISOString().slice(0, 16);
    }
    let id = typeof raw.id === "string" && ID.test(raw.id) && !seen.has(raw.id) ? raw.id : newMomentId();
    while (seen.has(id)) id = newMomentId();
    seen.add(id);
    out.push({ id, label, start, end });
  }
  return { ok: true, value: sortMoments(out) };
}

/**
 * The programme as instants, earliest first. A moment runs from its start to
 * its end, or to the next one's start when it has none or overlaps it (the
 * next one wins), the last one `OPEN_MOMENT_MS` at most. Between an end and the
 * next start, photos belong to no moment.
 */
export function momentRanges(moments: Moment[], timeZone: string): MomentRange[] {
  const starts = sortMoments(moments)
    .map((m) => ({ m, from: zonedToInstant(m.start, timeZone) }))
    .filter((x): x is { m: Moment; from: number } => x.from !== null);
  return starts.map(({ m, from }, i) => {
    const next = starts[i + 1]?.from;
    const end = m.end ? zonedToInstant(m.end, timeZone) : null;
    let to = end ?? next ?? from + OPEN_MOMENT_MS;
    if (next !== undefined && to > next) to = next;
    return { id: m.id, label: m.label, from, to: Math.max(to, from), ...(end === null && next === undefined ? { open: true } : {}) };
  });
}

/** The moment `instant` falls in, or null. */
export function momentAt(ranges: readonly MomentRange[], instant: number): MomentRange | null {
  for (const r of ranges) if (instant >= r.from && instant < r.to) return r;
  return null;
}

/** When a photo was taken, as far as the app knows: the EXIF date it trusted, or the upload. */
export const shotTime = (photo: { takenAt?: number | null; createdAt: number }) => photo.takenAt ?? photo.createdAt;
