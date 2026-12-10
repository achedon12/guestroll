import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function load(env: Record<string, string> = {}) {
  const fresh = await freshEnv(env);
  cleanup = fresh.cleanup;
  return { ...(await import("@/lib/analytics/server")), settings: await import("@/lib/settings") };
}

const MATOMO = { provider: "matomo" as const, url: "https://stats.example.com", siteId: "1", scope: ["home" as const, "guest" as const] };
const ENV = { ANALYTICS_PROVIDER: "umami", ANALYTICS_URL: "https://umami.example.com", ANALYTICS_SITE_ID: "4f1d9a3e-0c2b-4d7a-9e51-8a6b2c3d4e5f", ANALYTICS_SCOPE: "admin" };
const headers = (init: Record<string, string> = {}) => new Headers(init);

describe("analytics settings", () => {
  it("are off by default", async () => {
    const { activeAnalytics, analyticsForForm, analyticsForPage } = await load();
    expect(activeAnalytics()).toBeNull();
    expect(analyticsForPage(headers(), "/")).toBeNull();
    expect(analyticsForForm()).toEqual({ source: "none", provider: "none", url: "", siteId: "", scope: ["home"] });
  });

  it("follow what an owner saved, and turn off again", async () => {
    const { activeAnalytics, analyticsForForm, saveAnalytics } = await load();
    saveAnalytics(MATOMO);
    expect(activeAnalytics()).toEqual(MATOMO);
    expect(analyticsForForm()).toEqual({ source: "admin", ...MATOMO });
    saveAnalytics(null);
    expect(activeAnalytics()).toBeNull();
    expect(analyticsForForm().source).toBe("none");
  });

  it("ignore a stored value that doesn't pass the checks (edited by hand)", async () => {
    const { activeAnalytics, settings } = await load();
    settings.writeSetting("analytics", JSON.stringify({ ...MATOMO, url: "http://evil.example" }));
    expect(activeAnalytics()).toBeNull();
    settings.writeSetting("analytics", "{not json");
    expect(activeAnalytics()).toBeNull();
  });

  it("come from the environment when ANALYTICS_PROVIDER is set, over the saved ones", async () => {
    const { activeAnalytics, analyticsForForm, analyticsSource, saveAnalytics } = await load(ENV);
    saveAnalytics(MATOMO);
    expect(analyticsSource()).toBe("env");
    expect(activeAnalytics()).toMatchObject({ provider: "umami", scope: ["admin"] });
    expect(analyticsForForm()).toMatchObject({ source: "env", provider: "umami", url: "https://umami.example.com" });
  });

  it("stay off when the environment says none, whatever was saved", async () => {
    const { activeAnalytics, analyticsSource, saveAnalytics } = await load({ ANALYTICS_PROVIDER: "none" });
    saveAnalytics(MATOMO);
    expect(analyticsSource()).toBe("env");
    expect(activeAnalytics()).toBeNull();
  });

  it("are off in a public demo by default, whatever the demo account saved", async () => {
    const { activeAnalytics, analyticsForPage, saveAnalytics } = await load({ DEMO_MODE: "true" });
    saveAnalytics(MATOMO);
    expect(activeAnalytics()).toBeNull();
    expect(analyticsForPage(headers(), "/")).toBeNull();
  });

  it("are on in a public demo whose operator set them in the environment", async () => {
    const { activeAnalytics, analyticsForPage, analyticsSource } = await load({ ...ENV, ANALYTICS_SCOPE: "home,admin", DEMO_MODE: "true" });
    expect(analyticsSource()).toBe("env");
    expect(activeAnalytics()).toMatchObject({ provider: "umami", url: "https://umami.example.com", scope: ["home", "admin"] });
    expect(analyticsForPage(headers(), "/")).toMatchObject({ provider: "umami" });
    // the other rules still hold: Do Not Track, and the pages that never load a tracker
    expect(analyticsForPage(headers({ DNT: "1" }), "/")).toBeNull();
    expect(analyticsForPage(headers(), "/e/abc/booth")).toBeNull();
  });

  it("stay off in a public demo whose operator set ANALYTICS_PROVIDER=none", async () => {
    const { activeAnalytics } = await load({ ANALYTICS_PROVIDER: "none", DEMO_MODE: "true" });
    expect(activeAnalytics()).toBeNull();
  });

  it("are off for a visitor who sends Do Not Track or Global Privacy Control", async () => {
    const { analyticsForPage, saveAnalytics } = await load();
    saveAnalytics(MATOMO);
    expect(analyticsForPage(headers(), "/")).toEqual(MATOMO);
    expect(analyticsForPage(headers({ DNT: "1" }), "/")).toBeNull();
    expect(analyticsForPage(headers({ "Sec-GPC": "1" }), "/")).toBeNull();
    expect(analyticsForPage(headers({ DNT: "0" }), "/")).toEqual(MATOMO);
  });

  it("turn off, without failing the page, when the setting can't be read", async () => {
    const fresh = await freshEnv();
    cleanup = () => {
      vi.doUnmock("@/lib/settings");
      fresh.cleanup();
    };
    vi.doMock("@/lib/settings", () => ({
      readSetting: () => {
        throw new Error("database is locked");
      },
    }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { analyticsForPage, analyticsForRequest } = await import("@/lib/analytics/server");
    expect(analyticsForPage(headers(), "/")).toBeNull();
    expect(analyticsForRequest(headers())).toBeNull();
    expect(error).toHaveBeenCalledWith("[analytics] settings unreadable, tracker off:", "database is locked");
    error.mockRestore();
  });

  it("never reach the booth, the wall or a guest page out of scope", async () => {
    const { analyticsForPage, saveAnalytics } = await load();
    saveAnalytics(MATOMO);
    expect(analyticsForPage(headers(), "/e/marie")).toEqual(MATOMO);
    expect(analyticsForPage(headers(), "/e/marie/booth")).toBeNull();
    expect(analyticsForPage(headers(), "/admin/events/x/wall")).toBeNull();
    saveAnalytics({ ...MATOMO, scope: ["home", "admin"] });
    expect(analyticsForPage(headers(), "/e/marie")).toBeNull();
    expect(analyticsForPage(headers(), "/g/token")).toBeNull();
    expect(analyticsForPage(headers(), "/admin")).not.toBeNull();
  });
});
