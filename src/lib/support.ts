/**
 * Links to support the Guestroll project (Ko-fi, PayPal, GitHub Sponsors),
 * shown on the home page of an instance and nowhere a guest goes.
 *
 * They point at the project's own accounts unless the instance sets
 * `SUPPORT_KOFI_URL`, `SUPPORT_PAYPAL_URL` or `SUPPORT_GITHUB_URL`;
 * `SUPPORT_LINKS=off` removes them all. Read from the environment when the
 * server starts (`config.support`), never at build time.
 *
 * A value that is not an https address on the platform's own domain, with a
 * page after it, is dropped: a typo or a tampered `.env` cannot turn the
 * button into a link to anywhere. An empty value removes that one link.
 */
export type SupportPlatform = "kofi" | "paypal" | "github";

export interface SupportLink {
  platform: SupportPlatform;
  href: string;
}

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

const HOSTS: Record<SupportPlatform, readonly string[]> = {
  kofi: ["ko-fi.com", "www.ko-fi.com"],
  paypal: ["paypal.me", "www.paypal.me", "www.paypal.com"],
  github: ["github.com"],
};

/**
 * The link if `raw` is an https address on the platform's domain, with a page
 * (an account, not the bare home page), and no credentials or port; otherwise null.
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
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!HOSTS[platform].includes(url.hostname)) return null;
  const page = url.pathname.replace(/\/+$/, "");
  if (page === "") return null;
  // On github.com, only a sponsors page: not any repository or profile.
  if (platform === "github" && !/^\/sponsors\/[^/]+$/.test(page)) return null;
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
