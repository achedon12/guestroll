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

/**
 * The settings in force, before any per-visitor rule. In a public demo, only
 * what its operator set in the environment (ANALYTICS_PROVIDER and the rest):
 * the shared demo account can't turn a tracker on, and nothing is on by default.
 */
export function activeAnalytics(): AnalyticsSettings | null {
  if (config.analytics.fromEnv) return config.analytics.settings;
  return config.demo.enabled ? null : storedAnalytics();
}

/** Do Not Track or Global Privacy Control: the visitor asked not to be tracked. */
export const privacyRequested = (headers: Headers): boolean => headers.get("dnt")?.trim() === "1" || headers.get("sec-gpc")?.trim() === "1";

/**
 * The settings for this request: none for a visitor who asked not to be
 * tracked. Read by the proxy and the root layout on every page: a database
 * that can't be read turns the tracker off for this request instead of
 * failing the page.
 */
export function analyticsForRequest(headers: Headers): AnalyticsSettings | null {
  if (privacyRequested(headers)) return null;
  try {
    return activeAnalytics();
  } catch (error) {
    console.error("[analytics] settings unreadable, tracker off:", (error as Error).message);
    return null;
  }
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
  const settings = analyticsForRequest(headers);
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
