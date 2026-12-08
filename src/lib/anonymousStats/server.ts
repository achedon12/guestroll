import "server-only";
import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { deleteSetting, readSetting, writeSetting } from "@/lib/settings";
import pkg from "../../../package.json";
import { buildPing, firstPingAt, isInstanceId, nextPingAfter, PING_PATH, PING_TIMEOUT_MS, pingDue, statsArch, type PingBody } from "./settings";

/**
 * The instance's side of the opt-in anonymous statistics: the random id,
 * when the next ping is due, and the ping itself (see ./settings for what is
 * sent). Sharing is on while a state is stored: turning it off deletes the
 * state, id included, and turning it on again makes a new id.
 */

const KEY = "anonymous_stats";
/** Set once an owner answered the suggestion card (or chose in the form): it never shows again. */
const PROMPT_KEY = "anonymous_stats_prompt";

interface StatsState {
  instance: string;
  nextPingAt: number;
  /** Who turned it on: a state made because of ANONYMOUS_STATS=true goes away with the variable. */
  by: "env" | "admin";
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** The stored state, checked: anything malformed (edited by hand) reads as off. */
function storedState(): StatsState | null {
  const raw = readSetting(KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StatsState> | null;
    if (!value || !isInstanceId(value.instance) || typeof value.nextPingAt !== "number" || !Number.isFinite(value.nextPingAt)) return null;
    if (value.by !== "env" && value.by !== "admin") return null;
    return { instance: value.instance, nextPingAt: value.nextPingAt, by: value.by };
  } catch {
    return null;
  }
}

const writeState = (state: StatsState) => writeSetting(KEY, JSON.stringify(state));

/** A new state with a fresh random id: never derived from the host, an address or a secret. */
function createState(by: StatsState["by"], now: number, random: () => number): StatsState {
  const state: StatsState = { instance: randomUUID(), nextPingAt: firstPingAt(now, random()), by };
  writeState(state);
  return state;
}

/** Where the choice comes from: the environment wins as soon as ANONYMOUS_STATS is set. */
export const statsSource = (): "env" | "admin" | "none" => (config.anonymousStats.fromEnv ? "env" : storedState()?.by === "admin" ? "admin" : "none");

/**
 * Brings the stored state in line with the environment and returns the one
 * in force (null: nothing is sent). ANONYMOUS_STATS=true makes an id when
 * there is none, `false` deletes it; once the variable is removed, a state it
 * made goes too: only an owner's own choice outlives it. A malformed state is
 * deleted. Never anything in a public demo.
 */
export function reconcileStats(now = Date.now(), random: () => number = Math.random): StatsState | null {
  if (config.demo.enabled) return null;
  const raw = readSetting(KEY);
  const state = storedState();
  if (raw && !state) deleteSetting(KEY);
  const env = config.anonymousStats;
  if (env.fromEnv) {
    if (!env.enabled) {
      if (state) deleteSetting(KEY);
      return null;
    }
    return state ?? createState("env", now, random);
  }
  if (state?.by === "env") {
    deleteSetting(KEY);
    return null;
  }
  return state;
}

/**
 * An owner's choice in the form or the card. Turning on keeps the id when it
 * is already on, and makes a new one otherwise; turning off deletes it. The
 * suggestion card is answered either way. Refused (false) while the
 * environment decides, and in a demo.
 */
export function setStatsSharing(enabled: boolean, now = Date.now(), random: () => number = Math.random): boolean {
  if (config.demo.enabled || config.anonymousStats.fromEnv) return false;
  writeSetting(PROMPT_KEY, "answered");
  const state = reconcileStats(now, random);
  if (!enabled) deleteSetting(KEY);
  else if (!state) createState("admin", now, random);
  return true;
}

/** The exact body this instance sends (or would send, with `instance` once one is made). */
export const pingBody = (instance: string): PingBody => buildPing(instance, pkg.version, process.arch);

/** The receiver's full address. */
export const pingUrl = (): string => `${config.anonymousStats.url}${PING_PATH}`;

/** The only header set besides the content type: no default user agent naming the runtime. */
export const pingUserAgent = (): string => `guestroll/${pkg.version}`;

/**
 * Sends one ping. Any failure (no network, a timeout, an unexpected answer)
 * is logged at debug level and otherwise ignored: the next attempt is the
 * next day's. Redirects aren't followed, so the body never goes anywhere
 * but STATS_URL.
 */
async function sendPing(instance: string, fetcher: Fetcher): Promise<boolean> {
  try {
    const res = await fetcher(pingUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": pingUserAgent() },
      body: JSON.stringify(pingBody(instance)),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => {});
    if (res.status !== 204) console.debug(`[stats] ping answered ${res.status}`);
    return res.status === 204;
  } catch (error) {
    console.debug(`[stats] ping failed: ${(error as Error).message}`);
    return false;
  }
}

/**
 * Called by the scheduler on every tick: sends a ping when sharing is on and
 * one is due. The next due time is stored before sending, so a slow receiver,
 * a second tick or a restart can't send twice, and a failure is not retried
 * before the next day. Never throws.
 */
export async function maybeSendStats(now = Date.now(), fetcher: Fetcher = fetch, random: () => number = Math.random): Promise<"off" | "waiting" | "sent" | "failed"> {
  let state: StatsState | null;
  try {
    state = reconcileStats(now, random);
    if (!state) return "off";
    if (!pingDue(state.nextPingAt, now)) return "waiting";
    writeState({ ...state, nextPingAt: nextPingAfter(now, random()) });
  } catch (error) {
    console.debug(`[stats] state unreadable: ${(error as Error).message}`);
    return "failed";
  }
  return (await sendPing(state.instance, fetcher)) ? "sent" : "failed";
}

/** What the System settings show: the choice, who made it, and the exact request. */
export function statsForForm() {
  const state = reconcileStats();
  return {
    source: statsSource(),
    enabled: state !== null,
    instance: state?.instance ?? null,
    url: pingUrl(),
    userAgent: pingUserAgent(),
    version: pkg.version,
    arch: statsArch(process.arch),
  };
}

export type StatsFormState = ReturnType<typeof statsForForm>;

/** "No thanks" on the suggestion card. */
export const dismissStatsPrompt = (): void => writeSetting(PROMPT_KEY, "answered");

/**
 * Whether the dashboard may suggest sharing: to an owner, once, while it is
 * off and the environment doesn't decide, never in a demo.
 */
export function statsSuggestionAllowed(role: "owner" | "organizer"): boolean {
  if (role !== "owner" || config.demo.enabled || config.anonymousStats.fromEnv) return false;
  if (readSetting(PROMPT_KEY)) return false;
  return reconcileStats() === null;
}
