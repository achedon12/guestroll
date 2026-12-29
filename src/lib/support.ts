/**
 * Links to support the Guestroll project (Ko-fi, PayPal, GitHub Sponsors),
 * shown on the home page and in the admin of an instance (footer, Settings →
 * System, the card of `lib/supportPrompt.ts`), and nowhere a guest goes.
 *
 * They point at the project's own accounts unless the instance sets
 * `SUPPORT_KOFI_URL`, `SUPPORT_PAYPAL_URL` or `SUPPORT_GITHUB_URL`;
 * `SUPPORT_LINKS=off` removes them all. Read from the environment when the
 * server starts (`config.support`), never at build time.
 *
 * A value that is not an https address of an account page on the platform's
 * own domain is dropped, so a typo can't send the button somewhere else. It is
 * a guard against mistakes, not against whoever controls the server's
 * environment: they control the page anyway. An empty value removes that link.
 */
export type SupportPlatform = "kofi" | "paypal" | "github";

export interface SupportLink {
  platform: SupportPlatform;
  href: string;
}

/**
 * The project's discussion where hosts tell how their event went, linked from
 * the support card once an event is over. A plain link: nothing is sent from
 * the instance, the host decides whether to write.
 */
export const FEEDBACK_URL = "https://github.com/achedon12/guestroll/discussions/145";

/** Display order. */
export const SUPPORT_PLATFORMS: readonly SupportPlatform[] = ["kofi", "paypal", "github"];

/** Brand names, not translated. */
export const SUPPORT_PLATFORM_NAMES: Record<SupportPlatform, string> = { kofi: "Ko-fi", paypal: "PayPal", github: "GitHub Sponsors" };

/** The project's own accounts. */
export const SUPPORT_DEFAULTS: Record<SupportPlatform, string> = {
  kofi: "https://ko-fi.com/achedon12",
  paypal: "https://www.paypal.me/achedon12",
  github: "https://github.com/sponsors/achedon12",
};

/**
 * Where an account page may be, per platform: its hosts, and the exact shape
 * of its path. Nothing else on these domains is linked (a sign-in page, a
 * payment form carrying someone else's address in its query…).
 */
const NAME = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
const PAGES: Record<SupportPlatform, { hosts: readonly string[]; path: RegExp }[]> = {
  kofi: [{ hosts: ["ko-fi.com", "www.ko-fi.com"], path: new RegExp(`^/${NAME}$`) }],
  paypal: [
    { hosts: ["paypal.me", "www.paypal.me"], path: new RegExp(`^/${NAME}$`) },
    { hosts: ["www.paypal.com"], path: new RegExp(`^/paypalme/${NAME}$`) },
  ],
  github: [{ hosts: ["github.com"], path: new RegExp(`^/sponsors/${NAME}$`) }],
};

/**
 * The link if `raw` is an https address of an account page on the platform
 * (see PAGES), without credentials, port, query or fragment; otherwise null.
 */
export function supportUrl(raw: unknown, platform: SupportPlatform): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // A bare "?" or "#" leaves search and hash empty but stays in href: refuse it too.
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || /[?#]/.test(value)) return null;
  const path = url.pathname.replace(/\/$/, "");
  if (!PAGES[platform].some((page) => page.hosts.includes(url.hostname) && page.path.test(path))) return null;
  return url.href;
}

export interface SupportSettings {
  /** false: no link at all. */
  enabled: boolean;
  /** Per platform: undefined keeps the project's account, "" removes the link. */
  urls: Partial<Record<SupportPlatform, string | undefined>>;
}

/** The links to show, in display order. */
export function supportLinks(settings: SupportSettings): SupportLink[] {
  if (!settings.enabled) return [];
  return SUPPORT_PLATFORMS.flatMap((platform) => {
    const raw = settings.urls[platform];
    const href = supportUrl(raw === undefined ? SUPPORT_DEFAULTS[platform] : raw, platform);
    return href ? [{ platform, href }] : [];
  });
}
