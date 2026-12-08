import "server-only";
import { config } from "@/lib/config";
import { deleteSetting, readSetting, writeSetting } from "@/lib/settings";
import { documentAllowsTracker } from "./paths";
import { parseAnalytics, type AnalyticsSettings } from "./settings";

const KEY = "analytics";

/** Where the analytics settings come from: the environment wins as soon as ANALYTICS_PROVIDER is set. */
export const analyticsSource = (): "env" | "admin" | "none" => (config.analytics.fromEnv ? "env" : storedAnalytics() ? "admin" : "none");

/**
 * What an owner saved, checked again on every read: a value edited in the
 * database by hand must not reach the pages unchecked.
 */
function storedAnalytics(): AnalyticsSettings | null {
  const raw = readSetting(KEY);
  if (!raw) return null;
  try {
    const parsed = parseAnalytics(JSON.parse(raw) as Record<string, unknown>);
    return parsed.ok ? parsed.settings : null;
  } catch {
    return null;
  }
}

/** The settings in force, before any per-visitor rule. Never in a public demo: nothing leaves it. */
export function activeAnalytics(): AnalyticsSettings | null {
  if (config.demo.enabled) return null;
  return config.analytics.fromEnv ? config.analytics.settings : storedAnalytics();
}

/** Do Not Track or Global Privacy Control: the visitor asked not to be tracked. */
export const privacyRequested = (headers: Headers): boolean => headers.get("dnt")?.trim() === "1" || headers.get("sec-gpc")?.trim() === "1";

/** The settings for this request: none for a visitor who asked not to be tracked. */
export function analyticsForRequest(headers: Headers): AnalyticsSettings | null {
  return privacyRequested(headers) ? null : activeAnalytics();
}

/** Request header from the proxy to the root layout: `on` when the page may hold the tracker. */
export const ANALYTICS_HEADER = "x-guestroll-analytics";

/**
 * The settings for a page opened at `pathname`, or null: analytics off, a
 * visitor who asked not to be tracked, a page that never loads a tracker
 * (booth, wall, poster, invitation), or a guest's page while guest pages
 * are out of scope.
 */
export function analyticsForPage(headers: Headers, pathname: string): AnalyticsSettings | null {
  let settings: AnalyticsSettings | null;
  try {
    settings = analyticsForRequest(headers);
  } catch (error) {
    // Called by the proxy on every page: a database that can't be read turns
    // analytics off for this request instead of failing the page.
    console.error("[analytics] settings unreadable, tracker off:", (error as Error).message);
    return null;
  }
  return settings && documentAllowsTracker(pathname, settings.scope) ? settings : null;
}

/** Saves the owner's choice; null turns analytics off. Ignored when the environment sets them. */
export function saveAnalytics(settings: AnalyticsSettings | null): void {
  if (settings) writeSetting(KEY, JSON.stringify(settings));
  else deleteSetting(KEY);
}

/** What the System settings page shows and edits. */
export function analyticsForForm() {
  const source = analyticsSource();
  const current = source === "env" ? config.analytics.settings : storedAnalytics();
  return {
    source,
    provider: current?.provider ?? ("none" as const),
    url: current?.url ?? "",
    siteId: current?.siteId ?? "",
    scope: current?.scope ?? ["home" as const],
  };
}
