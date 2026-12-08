import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyPath, documentAllowsTracker, referrerFor, trackedPage } from "@/lib/analytics/paths";
import { analyticsFromEnv, parseAnalytics, parseScope, parseSiteId, parseTrackerUrl, trackerOrigin } from "@/lib/analytics/settings";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const UUID = "4f1d9a3e-0c2b-4d7a-9e51-8a6b2c3d4e5f";

describe("tracker address", () => {
  it.each([
    ["https://stats.example.com", "https://stats.example.com"],
    ["https://stats.example.com/", "https://stats.example.com"],
    ["  https://stats.example.com//  ", "https://stats.example.com"],
    ["https://example.com/matomo/", "https://example.com/matomo"],
    ["https://example.com:8443/a/b_c.d~e", "https://example.com:8443/a/b_c.d~e"],
    ["HTTPS://Stats.Example.COM", "https://stats.example.com"],
    ["https://192.168.1.20:8443", "https://192.168.1.20:8443"],
    ["https://[2001:db8::1]/matomo", "https://[2001:db8::1]/matomo"],
    ["https://stats", "https://stats"],
    ["https://statistiques.café.fr", "https://statistiques.xn--caf-dma.fr"],
  ])("reads %j as %j", (raw, url) => {
    expect(parseTrackerUrl(raw)).toEqual({ url });
  });

  it.each([
    ["http://stats.example.com", "https"],
    ["ftp://stats.example.com", "https"],
    ["javascript:alert(1)", "https"],
    ["data:text/javascript,alert(1)", "https"],
    ["//stats.example.com", "invalid"],
    ["stats.example.com", "invalid"],
    ["https://user:pass@stats.example.com", "invalid"],
    ["https://stats.example.com@evil.example", "invalid"],
    ["https://stats.example.com/?a=1", "invalid"],
    ["https://stats.example.com/#x", "invalid"],
    ["https://stats.example.com/a b", "invalid"],
    ["https://stats.example.com/\u0000", "invalid"],
    ["https://stats.example.com\\evil.example", "invalid"],
    ["https://stats.example.com/%2e%2e/x", "invalid"],
    ["https://stats.example.com/a\"onload=\"x", "invalid"],
    ["https://stats.example.com/a'b", "invalid"],
    ["https://stats.example.com//double", "invalid"],
    [`https://stats.example.com/${"a".repeat(600)}`, "invalid"],
    ["https://a;b.com", "invalid"],
    ["https://*.example.com", "invalid"],
    ['https://a"b.com', "invalid"],
    ["https://a{b}.com", "invalid"],
    ["https://a'b.com", "invalid"],
    ["https://a_b.example.com", "invalid"],
    ["https://-a.example.com", "invalid"],
    ["https://stats.example.com:0", "invalid"],
    ["https://stats.example.com/matomo.js", "base"],
    ["https://stats.example.com/script.js", "base"],
    ["https://stats.example.com/matomo.php", "base"],
    ["", "required"],
    ["   ", "required"],
    [undefined, "required"],
    [42, "required"],
    [["https://stats.example.com"], "required"],
  ])("refuses %j (%s)", (raw, error) => {
    expect(parseTrackerUrl(raw)).toEqual({ error });
  });

  it("gives the origin for the security policy, without the folder", () => {
    expect(trackerOrigin({ provider: "matomo", url: "https://example.com:8443/matomo", siteId: "1", scope: ["home"] })).toBe("https://example.com:8443");
  });
});

describe("site id", () => {
  it("takes Matomo's number, Umami's UUID and Plausible's domain", () => {
    expect(parseSiteId("matomo", " 12 ")).toBe("12");
    expect(parseSiteId("umami", UUID.toUpperCase())).toBe(UUID);
    expect(parseSiteId("plausible", "Photos.Example.com")).toBe("photos.example.com");
    expect(parseSiteId("plausible", "xn--caf-dma.fr")).toBe("xn--caf-dma.fr");
  });

  it.each([
    ["matomo", "0"],
    ["matomo", "01"],
    ["matomo", "-1"],
    ["matomo", "1.5"],
    ["matomo", "1e3"],
    ["matomo", "1234567890"],
    ["matomo", "1;alert(1)"],
    ["umami", "4f1d9a3e0c2b4d7a9e518a6b2c3d4e5f"],
    ["umami", `${UUID}x`],
    ["umami", "1"],
    ["plausible", "https://photos.example.com"],
    ["plausible", "photos.example.com/blog"],
    ["plausible", "localhost"],
    ["plausible", "-photos.example.com"],
    ["plausible", "photos..example.com"],
    ["plausible", "<script>.com"],
    ["plausible", ""],
  ] as const)("refuses %s site id %j", (provider, raw) => {
    expect(parseSiteId(provider, raw)).toBeNull();
  });

  it("refuses anything but a string", () => {
    expect(parseSiteId("matomo", 1)).toBeNull();
    expect(parseSiteId("umami", { id: UUID })).toBeNull();
  });
});

describe("scope", () => {
  it("reads a list or a comma-separated string, in a stable order, without duplicates", () => {
    expect(parseScope("guest, home")).toEqual(["home", "guest"]);
    expect(parseScope(["admin", "ADMIN", "home"])).toEqual(["home", "admin"]);
    expect(parseScope("home,")).toEqual(["home"]);
  });

  it.each([["home,booth"], ["wall"], [""], [","], [[]], [["home", 1]], [{ home: true }], [Array(11).fill("home")]])("refuses %j", (raw) => {
    expect(parseScope(raw)).toBeNull();
  });
});

describe("parseAnalytics", () => {
  it("turns analytics off with none or no provider, whatever the other fields", () => {
    expect(parseAnalytics({ provider: "none", url: "http://nope" })).toEqual({ ok: true, settings: null });
    expect(parseAnalytics({})).toEqual({ ok: true, settings: null });
  });

  it("refuses an unknown provider, Google Analytics included", () => {
    expect(parseAnalytics({ provider: "google", url: "https://a.example", siteId: "1" })).toEqual({ ok: false, errors: { provider: "invalid" } });
    expect(parseAnalytics({ provider: ["matomo"] })).toEqual({ ok: false, errors: { provider: "invalid" } });
  });

  it("reports every invalid field at once", () => {
    expect(parseAnalytics({ provider: "umami", url: "http://a.example", siteId: "12", scope: [] })).toEqual({
      ok: false,
      errors: { url: "https", siteId: "invalid", scope: "invalid" },
    });
    expect(parseAnalytics({ provider: "matomo", url: "", siteId: " " })).toEqual({ ok: false, errors: { url: "required", siteId: "required" } });
  });

  it("defaults the scope to the home page", () => {
    expect(parseAnalytics({ provider: "Matomo", url: "https://a.example/", siteId: "3" })).toEqual({
      ok: true,
      settings: { provider: "matomo", url: "https://a.example", siteId: "3", scope: ["home"] },
    });
  });
});

describe("analytics from the environment", () => {
  const env = (vars: Record<string, string>) => analyticsFromEnv(vars);

  it("is off and editable in the admin when ANALYTICS_PROVIDER is unset", () => {
    expect(env({})).toEqual({ fromEnv: false, settings: null });
    expect(env({ ANALYTICS_PROVIDER: "  " })).toEqual({ fromEnv: false, settings: null });
  });

  it("locks the admin form, even to keep it off", () => {
    expect(env({ ANALYTICS_PROVIDER: "none" })).toEqual({ fromEnv: true, settings: null });
    expect(env({ ANALYTICS_PROVIDER: "plausible", ANALYTICS_URL: "https://plausible.example.com", ANALYTICS_SITE_ID: "photos.example.com", ANALYTICS_SCOPE: "home,admin,guest" })).toEqual({
      fromEnv: true,
      settings: { provider: "plausible", url: "https://plausible.example.com", siteId: "photos.example.com", scope: ["home", "admin", "guest"] },
    });
  });

  it("still checks the other variables when the provider is none", () => {
    expect(env({ ANALYTICS_PROVIDER: "none", ANALYTICS_URL: "https://a.example", ANALYTICS_SITE_ID: "1", ANALYTICS_SCOPE: "home,guest" })).toEqual({ fromEnv: true, settings: null });
    expect(() => env({ ANALYTICS_PROVIDER: "none", ANALYTICS_URL: "http://a.example" })).toThrow('ANALYTICS_URL must be');
    expect(() => env({ ANALYTICS_PROVIDER: "none", ANALYTICS_SITE_ID: "not an id" })).toThrow('ANALYTICS_SITE_ID must be');
    expect(() => env({ ANALYTICS_PROVIDER: "none", ANALYTICS_SCOPE: "wall" })).toThrow('ANALYTICS_SCOPE must be');
  });

  it.each([
    [{ ANALYTICS_URL: "https://a.example" }, 'ANALYTICS_URL is set but ANALYTICS_PROVIDER is not'],
    [{ ANALYTICS_SCOPE: "admin" }, "ANALYTICS_SCOPE is set but ANALYTICS_PROVIDER is not"],
    [{ ANALYTICS_PROVIDER: "google" }, 'ANALYTICS_PROVIDER must be one of none, matomo, plausible, umami (got "google")'],
    [{ ANALYTICS_PROVIDER: "matomo", ANALYTICS_URL: "http://a.example", ANALYTICS_SITE_ID: "1" }, 'ANALYTICS_URL must be the tracker\'s https:// base address'],
    [{ ANALYTICS_PROVIDER: "matomo", ANALYTICS_SITE_ID: "1" }, 'ANALYTICS_URL must be'],
    [{ ANALYTICS_PROVIDER: "umami", ANALYTICS_URL: "https://a.example", ANALYTICS_SITE_ID: "12" }, 'ANALYTICS_SITE_ID must be Matomo\'s site id (a number), Umami\'s website id (a UUID) or the domain set in Plausible (got "12")'],
    [{ ANALYTICS_PROVIDER: "matomo", ANALYTICS_URL: "https://a.example", ANALYTICS_SITE_ID: "1", ANALYTICS_SCOPE: "home,wall" }, 'ANALYTICS_SCOPE must be a comma-separated list of home, admin, guest (got "home,wall")'],
  ])("refuses %j", (vars, message) => {
    expect(() => env(vars)).toThrow(message);
  });

  it("stops the configuration from loading on an invalid value", async () => {
    vi.resetModules();
    vi.stubEnv("ANALYTICS_PROVIDER", "matomo");
    vi.stubEnv("ANALYTICS_URL", "http://stats.example.com");
    vi.stubEnv("ANALYTICS_SITE_ID", "1");
    await expect(import("@/lib/config")).rejects.toThrow("ANALYTICS_URL must be");
  });
});

describe("page addresses sent to the tracker", () => {
  it.each([
    ["/", "home", "/", "Guestroll – home"],
    ["/e/marie-et-paul-2026", "guest", "/e/:event", "Guestroll – event"],
    ["/e/marie-et-paul-2026/", "guest", "/e/:event", "Guestroll – event"],
    ["/e/caf%C3%A9-%F0%9F%8E%89", "guest", "/e/:event", "Guestroll – event"],
    ["/e/a%2Fb", "guest", "/e/:event", "Guestroll – event"],
    ["/e/booth", "guest", "/e/:event", "Guestroll – event"],
    ["/g/Zx81-secretGalleryToken_abcdef", "guest", "/g/:link", "Guestroll – gallery"],
    ["/e/marie?at=table-4#photo-12", "guest", "/e/:event", "Guestroll – event"],
    ["/admin", "admin", "/admin", "Guestroll – admin"],
    ["/admin/login", "admin", "/admin/login", "Guestroll – sign-in"],
    ["/admin/events", "admin", "/admin/events", "Guestroll – admin"],
    ["/admin/events/new", "admin", "/admin/events/new", "Guestroll – admin"],
    ["/admin/events/01JABCDEF0123456789", "admin", "/admin/events/:id", "Guestroll – admin"],
    ["/admin/settings/system", "admin", "/admin/settings/system", "Guestroll – admin"],
  ])("%s is sent as a %s page %s", (pathname, scope, path, title) => {
    expect(classifyPath(pathname)).toEqual({ scope, path, title });
  });

  it.each(["/e/marie/booth", "/e/marie/booth/", "/admin/events/01JABC/wall", "/admin/events/01JABC/poster", "/admin/invite/inv-token-123", "/admin/invite"])(
    "%s never loads a tracker",
    (pathname) => {
      expect(classifyPath(pathname)).toBe("never");
    },
  );

  it("a place's link and its printed cards never send the place code", () => {
    // A table's QR code opens `/e/<slug>?at=<code>`: the same page as the event link.
    expect(classifyPath("/e/marie-et-paul-2026?at=he9febzg4n")).toEqual({ scope: "guest", path: "/e/:event", title: "Guestroll – event" });
    expect(JSON.stringify(trackedPage("/e/marie-et-paul-2026?at=he9febzg4n", ["guest"]))).not.toContain("he9febzg4n");
    // The cards of one place or of all of them: the poster page, never tracked.
    expect(classifyPath("/admin/events/01JABC/poster?spot=he9febzg4n")).toBe("never");
    expect(classifyPath("/admin/events/01JABC/poster?spot=all")).toBe("never");
  });

  it.each([
    "/e",
    "/g",
    "/e/marie/photos",
    "/g/token/extra",
    "/admin/events/01JABC/other",
    "/admin/settings/unknown",
    "/Admin",
    "/unknown-page",
    "//admin",
    "/admin//events",
    "/e/%E0%A4%A",
    "/e/%2e%2e",
    "/e/.",
    "e/marie",
    "",
  ])("%j is not sent at all", (pathname) => {
    expect(classifyPath(pathname)).toBeNull();
  });

  it("never lets a slug, a token or an id through, however it is spelled", () => {
    const secrets = ["marie-et-paul-2026", "Zx81-secretGalleryToken", "01JABCDEF0123456789", "caf%C3%A9", "café", "table-4"];
    const paths = [
      "/e/marie-et-paul-2026",
      "/e/marie-et-paul-2026?at=table-4",
      "/g/Zx81-secretGalleryToken",
      "/admin/events/01JABCDEF0123456789",
      "/e/caf%C3%A9",
      "/e/café",
      "/%65/marie-et-paul-2026",
    ];
    for (const pathname of paths) {
      const page = classifyPath(pathname);
      const sent = page && page !== "never" ? `${page.path} ${page.title}` : "";
      for (const secret of secrets) expect(sent, pathname).not.toContain(secret);
    }
  });

  it("keeps only the pages in scope", () => {
    expect(trackedPage("/", ["home"])?.path).toBe("/");
    expect(trackedPage("/admin", ["home"])).toBeNull();
    expect(trackedPage("/admin", ["admin"])?.path).toBe("/admin");
    expect(trackedPage("/e/marie", ["home", "admin"])).toBeNull();
    expect(trackedPage("/g/token", ["guest"])?.path).toBe("/g/:link");
    expect(trackedPage("/e/marie/booth", ["home", "admin", "guest"])).toBeNull();
    expect(trackedPage("/admin/events/x/wall", ["home", "admin", "guest"])).toBeNull();
    expect(trackedPage("/nope", ["home", "admin", "guest"])).toBeNull();
  });
});

describe("pages that may hold the tracker", () => {
  it("never the booth, the wall, the poster or an invitation, whatever the scope", () => {
    for (const pathname of ["/e/marie/booth", "/admin/events/x/wall", "/admin/events/x/poster", "/admin/invite/token"]) {
      expect(documentAllowsTracker(pathname, ["home", "admin", "guest"]), pathname).toBe(false);
    }
  });

  it("a guest's page only when guest pages are in scope", () => {
    expect(documentAllowsTracker("/e/marie", ["home", "admin"])).toBe(false);
    expect(documentAllowsTracker("/g/token", ["home"])).toBe(false);
    expect(documentAllowsTracker("/e/marie", ["guest"])).toBe(true);
    expect(documentAllowsTracker("/g/token", ["home", "guest"])).toBe(true);
    // Unknown addresses below an album or a gallery link are guest pages too.
    for (const pathname of ["/e/marie/nope", "/g/token/extra", "/e", "/g/", "/e/%E0%A4%A"]) {
      expect(documentAllowsTracker(pathname, ["home", "admin"]), pathname).toBe(false);
      expect(documentAllowsTracker(pathname, ["guest"]), pathname).toBe(true);
    }
    expect(documentAllowsTracker("/events", ["home"])).toBe(true);
  });

  it("home and admin pages even out of scope: a client-side navigation may lead to a page in scope", () => {
    expect(documentAllowsTracker("/", ["admin"])).toBe(true);
    expect(documentAllowsTracker("/admin", ["home"])).toBe(true);
    expect(documentAllowsTracker("/unknown", ["home"])).toBe(true);
  });
});

describe("referrer", () => {
  const own = "https://photos.example.com";

  it("keeps another site's origin only", () => {
    expect(referrerFor("https://mail.example.org/inbox/123?token=abc", own)).toBe("https://mail.example.org/");
    expect(referrerFor("http://news.example.net/", own)).toBe("http://news.example.net/");
  });

  it("drops this instance's own pages and anything that isn't a web address", () => {
    expect(referrerFor(`${own}/e/marie-et-paul`, own)).toBe("");
    expect(referrerFor(`${own}/g/secret-token`, own)).toBe("");
    expect(referrerFor("", own)).toBe("");
    expect(referrerFor("not a url", own)).toBe("");
    expect(referrerFor("android-app://com.google.android.gm/", own)).toBe("");
  });
});

describe("Do Not Track and Global Privacy Control", () => {
  const signal = async (nav: Record<string, unknown>, win: Record<string, unknown> = {}) => {
    const { privacySignal } = await import("@/lib/analytics/client");
    return privacySignal(nav as unknown as Navigator, win as unknown as Window);
  };

  it("respects either signal, in any of the forms browsers use", async () => {
    expect(await signal({ globalPrivacyControl: true })).toBe(true);
    expect(await signal({ doNotTrack: "1" })).toBe(true);
    expect(await signal({ doNotTrack: "yes" })).toBe(true);
    expect(await signal({ msDoNotTrack: "1" })).toBe(true);
    expect(await signal({}, { doNotTrack: "1" })).toBe(true);
  });

  it("tracks when neither is set", async () => {
    expect(await signal({})).toBe(false);
    expect(await signal({ doNotTrack: "0", globalPrivacyControl: false })).toBe(false);
    expect(await signal({ doNotTrack: "unspecified" })).toBe(false);
  });
});

describe("what the browser sends", () => {
  const page = { scope: "guest" as const, path: "/e/:event", title: "Guestroll – event" };

  /** A minimal page: the scripts it adds, and the requests it makes. */
  function fakePage() {
    const scripts: { src: string; attrs: Record<string, string>; load?: () => void }[] = [];
    const requests: { url: string; init: RequestInit }[] = [];
    const win: Record<string, unknown> = {};
    vi.stubGlobal("window", win);
    vi.stubGlobal("location", { origin: "https://photos.example.com", href: "https://photos.example.com/e/marie?at=4" });
    vi.stubGlobal("document", {
      createElement: () => {
        const el = {
          src: "",
          async: false,
          defer: false,
          referrerPolicy: "",
          attrs: {} as Record<string, string>,
          load: undefined as undefined | (() => void),
          setAttribute(name: string, value: string) {
            el.attrs[name] = value;
          },
          addEventListener(_: string, fn: () => void) {
            el.load = fn;
          },
        };
        return el;
      },
      head: { appendChild: (el: { src: string; attrs: Record<string, string>; load?: () => void }) => scripts.push(el) },
    });
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    return { scripts, requests, win };
  }

  it("Matomo: one script, no cookies, and the placeholder address, title and referrer", async () => {
    const { scripts, win } = fakePage();
    const { trackPageView } = await import("@/lib/analytics/client");
    const settings = { provider: "matomo" as const, url: "https://stats.example.com/m", siteId: "7", scope: ["guest" as const] };
    trackPageView(settings, page, "https://mail.example.org/");
    trackPageView(settings, { ...page, path: "/g/:link", title: "Guestroll – gallery" }, "");
    expect(scripts.map((s) => s.src)).toEqual(["https://stats.example.com/m/matomo.js"]);
    expect(win._paq).toEqual([
      ["disableCookies"],
      ["setDoNotTrack", true],
      ["setRequestMethod", "POST"],
      ["HeatmapSessionRecording::disable"],
      ["CrashAnalytics::disable"],
      ["FormAnalytics::disableFormAnalytics"],
      ["MediaAnalytics::disableMediaAnalytics"],
      ["setTrackerUrl", "https://stats.example.com/m/matomo.php"],
      ["setSiteId", "7"],
      ["setReferrerUrl", "https://mail.example.org/"],
      ["setCustomUrl", "https://photos.example.com/e/:event"],
      ["setDocumentTitle", "Guestroll – event"],
      ["trackPageView"],
      ["setReferrerUrl", ""],
      ["setCustomUrl", "https://photos.example.com/g/:link"],
      ["setDocumentTitle", "Guestroll – gallery"],
      ["trackPageView"],
    ]);
  });

  it("Umami: its script without automatic page views, every default overridden", async () => {
    const { scripts, win } = fakePage();
    const { trackPageView } = await import("@/lib/analytics/client");
    const settings = { provider: "umami" as const, url: "https://umami.example.com", siteId: UUID, scope: ["guest" as const] };
    trackPageView(settings, page, "");
    trackPageView(settings, page, "");
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toBe("https://umami.example.com/script.js");
    expect(scripts[0].attrs).toEqual({ "data-website-id": UUID, "data-host-url": "https://umami.example.com", "data-auto-track": "false", "data-do-not-track": "true" });
    // The script arrives: what waited is sent, with the defaults (the real address) replaced.
    const sent: Record<string, unknown>[] = [];
    win.umami = { track: (fn: (d: Record<string, unknown>) => Record<string, unknown>) => sent.push(fn({ website: UUID, url: "/e/marie?at=4", title: "Marie & Paul", referrer: "https://photos.example.com/g/secret", hostname: "photos.example.com" })) };
    scripts[0].load?.();
    trackPageView(settings, { ...page, path: "/g/:link", title: "Guestroll – gallery" }, "");
    expect(sent).toEqual([
      { website: UUID, url: "/e/:event", title: "Guestroll – event", referrer: "", hostname: "photos.example.com" },
      { website: UUID, url: "/e/:event", title: "Guestroll – event", referrer: "", hostname: "photos.example.com" },
      { website: UUID, url: "/g/:link", title: "Guestroll – gallery", referrer: "", hostname: "photos.example.com" },
    ]);
  });

  it("Plausible: no script, one request to its Events API without cookies", async () => {
    const { scripts, requests } = fakePage();
    const { trackPageView } = await import("@/lib/analytics/client");
    trackPageView({ provider: "plausible", url: "https://plausible.example.com", siteId: "photos.example.com", scope: ["guest"] }, page, "https://mail.example.org/");
    expect(scripts).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://plausible.example.com/api/event");
    expect(requests[0].init).toMatchObject({ method: "POST", credentials: "omit", referrerPolicy: "no-referrer", keepalive: true });
    expect(JSON.parse(requests[0].init.body as string)).toEqual({
      name: "pageview",
      url: "https://photos.example.com/e/:event",
      domain: "photos.example.com",
      referrer: "https://mail.example.org/",
    });
  });

  it("sends the referrer with the first page view of a page load only", async () => {
    const { requests } = fakePage();
    const { trackPageView } = await import("@/lib/analytics/client");
    const settings = { provider: "plausible" as const, url: "https://plausible.example.com", siteId: "photos.example.com", scope: ["guest" as const] };
    trackPageView(settings, page, "https://mail.example.org/");
    trackPageView(settings, page, "https://mail.example.org/");
    expect(requests.map((r) => JSON.parse(r.init.body as string).referrer)).toEqual(["https://mail.example.org/", null]);
  });

  it("ignores settings changed after the page loaded, until the next full load", async () => {
    const { requests } = fakePage();
    const { trackPageView } = await import("@/lib/analytics/client");
    const settings = { provider: "plausible" as const, url: "https://plausible.example.com", siteId: "photos.example.com", scope: ["guest" as const] };
    trackPageView(settings, page, "");
    trackPageView({ ...settings, siteId: "other.example.com" }, page, "");
    trackPageView({ ...settings, url: "https://elsewhere.example.com" }, page, "");
    expect(requests.map((r) => r.url)).toEqual(["https://plausible.example.com/api/event"]);
  });
});

describe("page views from the layout's component", () => {
  const settings = { provider: "plausible" as const, url: "https://plausible.example.com", siteId: "photos.example.com", scope: ["home" as const, "guest" as const] };

  /** Loads the module fresh in a page opened at `opened`, with fetch recorded. */
  async function openedAt(opened: string, nav: Record<string, unknown> = {}) {
    const sent: string[] = [];
    vi.stubGlobal("window", { location: { pathname: opened, origin: "https://photos.example.com" } });
    vi.stubGlobal("location", { origin: "https://photos.example.com" });
    vi.stubGlobal("navigator", nav);
    vi.stubGlobal("document", { referrer: "" });
    vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string).url);
      return Promise.resolve(new Response(null, { status: 202 }));
    });
    vi.resetModules();
    const { pageView } = await import("@/lib/analytics/browser");
    return { pageView, sent };
  }

  it("sends one view per address, client-side navigations included", async () => {
    const { pageView, sent } = await openedAt("/");
    pageView(settings, "/");
    pageView(settings, "/");
    pageView(settings, "/admin");
    pageView(settings, "/e/marie");
    expect(sent).toEqual(["https://photos.example.com/", "https://photos.example.com/e/:event"]);
  });

  it("sends nothing for a page opened on the booth, even after a navigation", async () => {
    const { pageView, sent } = await openedAt("/e/marie/booth");
    pageView(settings, "/e/marie/booth");
    pageView(settings, "/e/marie");
    expect(sent).toEqual([]);
  });

  it("sends nothing when the browser asks not to be tracked", async () => {
    const { pageView, sent } = await openedAt("/", { globalPrivacyControl: true });
    pageView(settings, "/");
    expect(sent).toEqual([]);
  });
});
