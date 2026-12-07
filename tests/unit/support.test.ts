import { afterEach, describe, expect, it, vi } from "vitest";
import { SUPPORT_DEFAULTS, supportLinks, supportUrl } from "@/lib/support";

/**
 * Links to support the project: only an https page on the platform's own
 * domain is ever linked; anything else is dropped, and SUPPORT_LINKS=off
 * removes them all.
 */
describe("supportUrl", () => {
  it("accepts the platforms' https pages", () => {
    expect(supportUrl("https://ko-fi.com/achedon12", "kofi")).toBe("https://ko-fi.com/achedon12");
    expect(supportUrl("https://www.ko-fi.com/someone", "kofi")).toBe("https://www.ko-fi.com/someone");
    expect(supportUrl("  https://paypal.me/someone  ", "paypal")).toBe("https://paypal.me/someone");
    expect(supportUrl("https://www.paypal.me/achedon12", "paypal")).toBe("https://www.paypal.me/achedon12");
    expect(supportUrl("https://www.paypal.com/paypalme/someone", "paypal")).toBe("https://www.paypal.com/paypalme/someone");
    expect(supportUrl("https://github.com/sponsors/achedon12", "github")).toBe("https://github.com/sponsors/achedon12");
    expect(supportUrl("https://github.com/sponsors/achedon12/", "github")).toBe("https://github.com/sponsors/achedon12/");
  });

  it("refuses empty, malformed or non-string values", () => {
    for (const raw of [undefined, null, "", "   ", "ko-fi.com/achedon12", "//ko-fi.com/achedon12", "not a url", 42, {}, ["https://ko-fi.com/x"]]) {
      expect(supportUrl(raw, "kofi")).toBeNull();
    }
  });

  it("refuses anything but https", () => {
    expect(supportUrl("http://ko-fi.com/achedon12", "kofi")).toBeNull();
    expect(supportUrl("javascript:alert(1)", "kofi")).toBeNull();
    expect(supportUrl("JavaScript://ko-fi.com/%0aalert(1)", "kofi")).toBeNull();
    expect(supportUrl("data:text/html,<script>alert(1)</script>", "paypal")).toBeNull();
    expect(supportUrl("ftp://ko-fi.com/achedon12", "kofi")).toBeNull();
    expect(supportUrl("wss://github.com/sponsors/achedon12", "github")).toBeNull();
  });

  it("refuses another host, a look-alike or the other platform's domain", () => {
    expect(supportUrl("https://evil.example/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com.evil.example/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://evil-ko-fi.com/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://xn--ko-fi-9ra.com/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://paypal.me/someone", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com/achedon12", "paypal")).toBeNull();
    expect(supportUrl("https://paypal.com/paypalme/someone", "paypal")).toBeNull();
    expect(supportUrl("https://gist.github.com/sponsors/achedon12", "github")).toBeNull();
    expect(supportUrl("https://ko-fi.com@evil.example/achedon12", "kofi")).toBeNull();
  });

  it("refuses credentials, a port or the bare home page", () => {
    expect(supportUrl("https://user:pass@ko-fi.com/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://user@ko-fi.com/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com:8443/achedon12", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com/", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com///", "kofi")).toBeNull();
    expect(supportUrl("https://www.paypal.me/", "paypal")).toBeNull();
  });

  it("only takes an account page on PayPal", () => {
    expect(supportUrl("https://www.paypal.com/signin", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.com/cgi-bin/webscr?cmd=_donations&business=attacker@example.com", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.com/donate?hosted_button_id=X", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.com/paypalme", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.com/paypalme/someone/5", "paypal")).toBeNull();
    expect(supportUrl("https://paypal.me/someone/10EUR", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.me/someone?country.x=FR", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.me/someone#pay", "paypal")).toBeNull();
    expect(supportUrl("https://www.paypal.com/paypalme/../signin", "paypal")).toBeNull();
  });

  it("refuses a bare ? or # after the page, which the URL parser would keep in the link", () => {
    expect(supportUrl("https://ko-fi.com/achedon12?", "kofi")).toBeNull();
    expect(supportUrl("https://www.paypal.me/achedon12#", "paypal")).toBeNull();
    expect(supportUrl("https://github.com/sponsors/achedon12/?", "github")).toBeNull();
    expect(supportUrl("https://ko-fi.com/achedon12", "kofi")).toBe("https://ko-fi.com/achedon12");
  });

  it("only takes one account name on Ko-fi", () => {
    expect(supportUrl("https://ko-fi.com/achedon12/shop", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com/account/login", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com/achedon12?ref=x", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com/%2e%2e", "kofi")).toBeNull();
    expect(supportUrl("https://ko-fi.com/" + "a".repeat(65), "kofi")).toBeNull();
  });

  it("only takes a sponsors page on github.com", () => {
    expect(supportUrl("https://github.com/achedon12", "github")).toBeNull();
    expect(supportUrl("https://github.com/achedon12/guestroll", "github")).toBeNull();
    expect(supportUrl("https://github.com/sponsors", "github")).toBeNull();
    expect(supportUrl("https://github.com/sponsors/achedon12/dashboard", "github")).toBeNull();
    expect(supportUrl("https://github.com/login?return_to=/sponsors/x", "github")).toBeNull();
  });
});

describe("supportLinks", () => {
  it("points at the project's accounts by default, Ko-fi first", () => {
    expect(supportLinks({ enabled: true, urls: {} })).toEqual([
      { platform: "kofi", href: "https://ko-fi.com/achedon12" },
      { platform: "paypal", href: "https://www.paypal.me/achedon12" },
      { platform: "github", href: "https://github.com/sponsors/achedon12" },
    ]);
    // the defaults pass their own check
    for (const [platform, href] of Object.entries(SUPPORT_DEFAULTS)) expect(supportUrl(href, platform as "kofi")).toBe(href);
  });

  it("shows nothing when turned off, whatever the URLs", () => {
    expect(supportLinks({ enabled: false, urls: {} })).toEqual([]);
    expect(supportLinks({ enabled: false, urls: { kofi: "https://ko-fi.com/someone" } })).toEqual([]);
  });

  it("takes a valid override, drops an invalid one and removes an empty one", () => {
    expect(
      supportLinks({
        enabled: true,
        urls: { kofi: "https://ko-fi.com/someone", paypal: "javascript:alert(1)", github: "" },
      }),
    ).toEqual([{ platform: "kofi", href: "https://ko-fi.com/someone" }]);
    expect(supportLinks({ enabled: true, urls: { kofi: "http://ko-fi.com/x", paypal: "https://evil.example/x", github: "https://github.com/x" } })).toEqual([]);
  });
});

describe("config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load() {
    vi.resetModules();
    return (await import("@/lib/config")).config;
  }

  it("reads SUPPORT_LINKS and the URLs from the environment", async () => {
    vi.stubEnv("SUPPORT_LINKS", "off");
    expect((await load()).support.enabled).toBe(false);
    for (const off of ["false", "0", "no", "OFF"]) {
      vi.stubEnv("SUPPORT_LINKS", off);
      expect((await load()).support.enabled).toBe(false);
    }
    vi.stubEnv("SUPPORT_LINKS", "on");
    vi.stubEnv("SUPPORT_KOFI_URL", "https://ko-fi.com/someone");
    const config = await load();
    expect(config.support.enabled).toBe(true);
    expect(supportLinks(config.support)[0]).toEqual({ platform: "kofi", href: "https://ko-fi.com/someone" });
  });

  it("defaults to the showcase home page, and keeps it with a warning on an unknown value", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("HOME_PAGE", "");
    expect((await load()).homePage).toBe("showcase");
    vi.stubEnv("HOME_PAGE", "minimal");
    expect((await load()).homePage).toBe("minimal");
    expect(warn).not.toHaveBeenCalled();
    // A cosmetic setting: a typo must not take the instance down.
    vi.stubEnv("HOME_PAGE", "promo");
    expect((await load()).homePage).toBe("showcase");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('HOME_PAGE must be showcase or minimal (got "promo")'));
    // Once per process, however many times the module is evaluated.
    await load();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
