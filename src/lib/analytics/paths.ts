import type { AnalyticsScope } from "./settings";

/**
 * What the tracker may learn about a page: a path from a fixed list, with
 * every slug, token and id replaced by a placeholder, and a title that never
 * names the event. Built from a list of known routes rather than by cleaning
 * the real address: a route added later is not tracked until it is listed
 * here, instead of leaking whatever its address holds.
 */
export interface TrackedPage {
  scope: AnalyticsScope;
  /** `/e/:event`, `/g/:link`, `/admin/events/:id`…: no query string, no fragment. */
  path: string;
  title: string;
}

/**
 * `never`: pages where no tracker runs at all, whatever the scope: the photo
 * booth and the live wall (on screens in the room), the poster, and the
 * invitation to the admin (a private link). The browser doesn't even get the
 * tracker's address in the page's security policy.
 */
export type PageClass = TrackedPage | "never" | null;

const TITLE = "Guestroll";
const title = (label: string) => `${TITLE} – ${label}`;

const ADMIN_PAGES = new Set(["", "events", "events/new", "settings", "settings/account", "settings/team", "settings/notifications", "settings/data", "settings/system", "login"]);

/**
 * Splits a path into decoded segments, or null when it can't be read (a broken
 * percent escape, an empty segment, `.` or `..`): such an address is never sent.
 */
function segments(pathname: string): string[] | null {
  if (!pathname.startsWith("/")) return null;
  const trimmed = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  if (trimmed === "/") return [];
  const parts = trimmed.slice(1).split("/");
  const decoded: string[] = [];
  for (const part of parts) {
    let value: string;
    try {
      value = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!value || value === "." || value === "..") return null;
    decoded.push(value);
  }
  return decoded;
}

/**
 * The page as the tracker may see it, `never` for pages that must not load a
 * tracker, or null for addresses it should not hear about (unknown pages,
 * 404s). Takes a path only: callers drop the query string and the fragment.
 */
export function classifyPath(pathname: string): PageClass {
  // A query string or a fragment never reaches the tracker, even if a caller passes one.
  const parts = segments(pathname.split(/[?#]/, 1)[0]);
  if (!parts) return null;
  if (parts.length === 0) return { scope: "home", path: "/", title: title("home") };
  const [first, ...rest] = parts;

  if (first === "e" && rest.length === 1) return { scope: "guest", path: "/e/:event", title: title("event") };
  if (first === "e" && rest.length === 2 && rest[1] === "booth") return "never";
  if (first === "g" && rest.length === 1) return { scope: "guest", path: "/g/:link", title: title("gallery") };

  if (first === "admin") {
    if (rest[0] === "invite" || rest[0] === "confirm-email") return "never";
    if (rest[0] === "events" && rest.length === 3 && (rest[2] === "wall" || rest[2] === "poster")) return "never";
    const sub = rest.join("/");
    if (ADMIN_PAGES.has(sub)) return { scope: "admin", path: sub ? `/admin/${sub}` : "/admin", title: title(sub === "login" ? "sign-in" : "admin") };
    if (rest[0] === "events" && rest.length === 2) return { scope: "admin", path: "/admin/events/:id", title: title("admin") };
  }
  return null;
}

/** The page to send for `pathname` with this scope, or null when nothing may be sent. */
export function trackedPage(pathname: string, scope: readonly AnalyticsScope[]): TrackedPage | null {
  const page = classifyPath(pathname);
  return page && page !== "never" && scope.includes(page.scope) ? page : null;
}

/**
 * The referrer the tracker may see, for the first page of a visit only: the
 * other site's origin (`https://mail.example.com/`), never its path, and
 * nothing for a page of this instance (the previous page's address could
 * hold an event's slug or a gallery link).
 */
export function referrerFor(referrer: string, ownOrigin: string): string {
  if (!referrer) return "";
  try {
    const url = new URL(referrer);
    if (url.origin === ownOrigin || (url.protocol !== "https:" && url.protocol !== "http:")) return "";
    return `${url.origin}/`;
  } catch {
    return "";
  }
}

/**
 * Whether a page opened at `pathname` may hold the tracker at all (its
 * address in the security policy, the component that loads it). Not on the
 * pages that never load one, and not on a guest's page unless guest pages
 * are in scope. Home and admin pages out of scope still may: a client-side
 * navigation from one to a page in scope keeps the same document.
 */
export function documentAllowsTracker(pathname: string, scope: readonly AnalyticsScope[]): boolean {
  const page = classifyPath(pathname);
  if (page === "never") return false;
  // An unknown address under /e/ or /g/ (a 404 below an album) is still a guest's page.
  const guest = page ? page.scope === "guest" : /^\/(e|g)(\/|$)/.test(pathname);
  return !guest || scope.includes("guest");
}
