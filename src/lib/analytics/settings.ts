/**
 * Optional web analytics for the people who run the instance: which tracker,
 * where it lives, and which pages it may see. Pure (no server or browser API):
 * read by the configuration at startup, the admin route and the browser.
 *
 * Only self-hostable, cookieless trackers: Google Analytics would need a
 * consent banner, and nothing here asks a guest for consent.
 */

export const ANALYTICS_PROVIDERS = ["matomo", "plausible", "umami"] as const;
export type AnalyticsProvider = (typeof ANALYTICS_PROVIDERS)[number];

/** `home` is the root URL, `admin` the admin pages, `guest` the album and gallery-link pages. */
export const ANALYTICS_SCOPES = ["home", "admin", "guest"] as const;
export type AnalyticsScope = (typeof ANALYTICS_SCOPES)[number];

export interface AnalyticsSettings {
  provider: AnalyticsProvider;
  /** The tracker's base address, `https://` only, without a trailing slash, query or fragment. */
  url: string;
  /** Matomo's site id (a number), Umami's website id (a UUID) or the site's domain in Plausible. */
  siteId: string;
  scope: AnalyticsScope[];
}

export type AnalyticsField = "provider" | "url" | "siteId" | "scope";

/**
 * Why a value was refused, per field: `required`, `invalid`, `https` (an
 * address that isn't https://) or `base` (the script's address instead of
 * the tracker's).
 */
export type AnalyticsErrors = Partial<Record<AnalyticsField, "required" | "invalid" | "https" | "base">>;

export type ParsedAnalytics = { ok: true; settings: AnalyticsSettings | null } | { ok: false; errors: AnalyticsErrors };

export const DEFAULT_ANALYTICS_SCOPE: AnalyticsScope[] = ["home"];

const MATOMO_SITE_ID = /^[1-9][0-9]{0,8}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A host name as Plausible stores it: lowercase labels, punycode for the others.
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;
// The tracker's host, as the URL parser gives it (lowercase, punycode): DNS
// labels (an IPv4 address is one too), or a bracketed IPv6 address.
const HOST = /^(?:(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])$/;

/**
 * The tracker's base address, normalized (`https://stats.example.com/matomo`),
 * or why it is refused. The browser of every visitor in scope loads its
 * script and sends hits there: no plain http, no credentials, nothing that
 * would turn the address into something else than an origin and a folder.
 */
export function parseTrackerUrl(raw: unknown): { url: string } | { error: "required" | "invalid" | "https" | "base" } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "required" };
  const text = raw.trim();
  // Whitespace or control characters inside, or something too long to be an address.
  // Percent escapes too: the URL parser would resolve `%2e%2e` into another folder.
  if (text.length > 512 || /[\s\u0000-\u001f\u007f\\%]/.test(text)) return { error: "invalid" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { error: "invalid" };
  }
  if (url.protocol !== "https:") return { error: "https" };
  if (!url.hostname || url.username || url.password || text.includes("?") || text.includes("#") || text.includes("@")) return { error: "invalid" };
  // The origin goes into the page's security policy: a host with `;`, `*`, quotes
  // or braces could add or widen a directive there.
  if (!HOST.test(url.hostname) || url.port === "0") return { error: "invalid" };
  // Only plain path segments: letters, digits and - . _ ~
  if (!/^(\/[A-Za-z0-9._~-]+)*\/*$/.test(url.pathname)) return { error: "invalid" };
  const path = url.pathname.replace(/\/+$/, "");
  // The script's own address (…/matomo.js, …/script.js, …/matomo.php) instead of the tracker's.
  if (/\.(js|php)$/i.test(path)) return { error: "base" };
  return { url: `${url.origin}${path}` };
}

/** The site id in the form the provider expects, or null when it isn't one. */
export function parseSiteId(provider: AnalyticsProvider, raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (provider === "matomo") return MATOMO_SITE_ID.test(text) ? text : null;
  const lower = text.toLowerCase();
  if (provider === "umami") return UUID.test(lower) ? lower : null;
  return DOMAIN.test(lower) ? lower : null;
}

/**
 * The pages in scope, from a list or a comma-separated string, in a stable
 * order and without duplicates; null when one of them isn't a known scope or
 * none is given.
 */
export function parseScope(raw: unknown): AnalyticsScope[] | null {
  // In a string, an empty item ("home,") is a slip of the comma, not a scope.
  const items: unknown[] | null = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",").filter((item) => item.trim()) : null;
  if (!items?.length || items.length > 10) return null;
  const names = items.map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""));
  if (!names.every((name) => (ANALYTICS_SCOPES as readonly string[]).includes(name))) return null;
  return ANALYTICS_SCOPES.filter((name) => names.includes(name));
}

/**
 * Checks a whole configuration, from the environment or the admin form.
 * `provider` `none` (or empty) turns analytics off; the other fields are then
 * ignored. Every field is checked, so the form can show every error at once.
 */
export function parseAnalytics(input: { provider?: unknown; url?: unknown; siteId?: unknown; scope?: unknown }): ParsedAnalytics {
  const provider = typeof input.provider === "string" ? input.provider.trim().toLowerCase() : input.provider;
  if (provider === undefined || provider === "" || provider === "none") return { ok: true, settings: null };
  if (typeof provider !== "string" || !(ANALYTICS_PROVIDERS as readonly string[]).includes(provider)) return { ok: false, errors: { provider: "invalid" } };
  const errors: AnalyticsErrors = {};
  const url = parseTrackerUrl(input.url);
  if ("error" in url) errors.url = url.error;
  const blankSiteId = typeof input.siteId !== "string" || !input.siteId.trim();
  const siteId = parseSiteId(provider as AnalyticsProvider, input.siteId);
  if (!siteId) errors.siteId = blankSiteId ? "required" : "invalid";
  const blankScope = input.scope === undefined || input.scope === null || (typeof input.scope === "string" && !input.scope.trim());
  const scope = blankScope ? DEFAULT_ANALYTICS_SCOPE : parseScope(input.scope);
  if (!scope) errors.scope = "invalid";
  if ("error" in url || !siteId || !scope) return { ok: false, errors };
  return { ok: true, settings: { provider: provider as AnalyticsProvider, url: url.url, siteId, scope } };
}

const ENV_NAMES: Record<AnalyticsField, string> = {
  provider: "ANALYTICS_PROVIDER",
  url: "ANALYTICS_URL",
  siteId: "ANALYTICS_SITE_ID",
  scope: "ANALYTICS_SCOPE",
};

const ENV_RULES: Record<AnalyticsField, string> = {
  provider: `one of none, ${ANALYTICS_PROVIDERS.join(", ")}`,
  url: "the tracker's https:// base address, without query, fragment or script name",
  siteId: "Matomo's site id (a number), Umami's website id (a UUID) or the domain set in Plausible",
  scope: `a comma-separated list of ${ANALYTICS_SCOPES.join(", ")}`,
};

/**
 * Analytics from the environment. `fromEnv` is true as soon as
 * ANALYTICS_PROVIDER is set (`none` included): the admin form is then
 * read-only. An invalid value throws, naming the variable, so the server
 * refuses to start instead of tracking something else than intended.
 */
export function analyticsFromEnv(env: Record<string, string | undefined> = process.env): { fromEnv: boolean; settings: AnalyticsSettings | null } {
  const value = (field: AnalyticsField) => env[ENV_NAMES[field]]?.trim() ?? "";
  if (!value("provider")) {
    const stray = (["url", "siteId", "scope"] as const).find((field) => value(field));
    if (stray) throw new Error(`${ENV_NAMES[stray]} is set but ANALYTICS_PROVIDER is not: set ANALYTICS_PROVIDER (${ENV_RULES.provider})`);
    return { fromEnv: false, settings: null };
  }
  const fail = (field: AnalyticsField) => new Error(`${ENV_NAMES[field]} must be ${ENV_RULES[field]} (got "${env[ENV_NAMES[field]] ?? ""}")`);
  if (value("provider").toLowerCase() === "none") {
    // Off, but a value left next to it is still checked: switching the provider
    // back on must not reveal a typo only then.
    if (value("url") && "error" in parseTrackerUrl(value("url"))) throw fail("url");
    if (value("siteId") && !ANALYTICS_PROVIDERS.some((provider) => parseSiteId(provider, value("siteId")))) throw fail("siteId");
    if (value("scope") && !parseScope(value("scope"))) throw fail("scope");
    return { fromEnv: true, settings: null };
  }
  const parsed = parseAnalytics({ provider: value("provider"), url: value("url"), siteId: value("siteId"), scope: value("scope") });
  if (!parsed.ok) {
    const field = (Object.keys(parsed.errors) as AnalyticsField[])[0];
    throw fail(field);
  }
  return { fromEnv: true, settings: parsed.settings };
}

/** The origin the browser talks to, for the Content-Security-Policy. */
export const trackerOrigin = (settings: AnalyticsSettings): string => new URL(settings.url).origin;

/** Plausible gets its hits straight from this page: only Matomo and Umami load a script. */
export const loadsScript = (provider: AnalyticsProvider): boolean => provider !== "plausible";
