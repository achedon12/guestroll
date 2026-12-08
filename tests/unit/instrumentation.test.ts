import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("server start", () => {
  it("exits with code 1 and names the variable when a setting is invalid", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("MAX_UPLOAD_MB", "25.0");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // The real exit would end the test run: stop at it instead.
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as typeof process.exit);
    const { register } = await import("@/instrumentation");
    await expect(register()).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledWith('[config] MAX_UPLOAD_MB must be an integer >= 1 (got "25.0")');
  });

  it("keeps running on an ADMIN_EMAIL that isn't an email address, ignoring it, with a warning", async () => {
    const env = await freshEnv({ NEXT_RUNTIME: "nodejs", ADMIN_EMAIL: "admin" });
    delete (globalThis as { guestrollEmailWarned?: unknown }).guestrollEmailWarned;
    try {
      vi.doMock("@/lib/scheduler", () => ({ startScheduler: vi.fn() }));
      vi.doMock("@/lib/backupSchedule", () => ({ startBackupSchedule: vi.fn() }));
      vi.spyOn(console, "log").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
        throw new Error(`exit ${code}`);
      }) as typeof process.exit);
      const { register } = await import("@/instrumentation");
      await expect(register()).resolves.toBeUndefined();
      expect(exit).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith('[config] ADMIN_EMAIL must be an email address (got "admin"): ignored, as if unset (no sign-in address, no alerts to it).');
      // Neither the owner's sign-in address nor where alerts go.
      expect((await import("@/lib/accounts")).getAccountByUsername("admin")?.email).toBeNull();
      expect((await import("@/lib/mail/settings")).getAdminEmail()).toBe("");
    } finally {
      vi.doUnmock("@/lib/scheduler");
      vi.doUnmock("@/lib/backupSchedule");
      env.cleanup();
    }
  });

  it("exits with code 1 on an analytics tracker that isn't https", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("ANALYTICS_PROVIDER", "matomo");
    vi.stubEnv("ANALYTICS_URL", "http://stats.example.com");
    vi.stubEnv("ANALYTICS_SITE_ID", "1");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as typeof process.exit);
    const { register } = await import("@/instrumentation");
    await expect(register()).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(error.mock.calls[0][0]).toMatch(/^\[config\] ANALYTICS_URL must be the tracker's https:\/\/ base address/);
  });

  it.each([
    [{ ANONYMOUS_STATS: "ture" }, '[config] ANONYMOUS_STATS must be true or false (got "ture")'],
    [{ STATS_URL: "http://stats.example.com" }, '[config] STATS_URL must be an https:// address without user name, password, query string or fragment (got "http://stats.example.com")'],
  ])("exits with code 1 on an invalid anonymous statistics setting (%j)", async (env, line) => {
    vi.resetModules();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as typeof process.exit);
    const { register } = await import("@/instrumentation");
    await expect(register()).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledWith(line);
  });

  it("starts without exiting when every setting is valid", async () => {
    const env = await freshEnv({ NEXT_RUNTIME: "nodejs", MAX_UPLOAD_MB: " 30 " });
    try {
      // The timers they start would outlive the test.
      vi.doMock("@/lib/scheduler", () => ({ startScheduler: vi.fn() }));
      vi.doMock("@/lib/backupSchedule", () => ({ startBackupSchedule: vi.fn() }));
      vi.spyOn(console, "log").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
        throw new Error(`exit ${code}`);
      }) as typeof process.exit);
      const { register } = await import("@/instrumentation");
      await expect(register()).resolves.toBeUndefined();
      expect(exit).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect((await import("@/lib/scheduler")).startScheduler).toHaveBeenCalled();
    } finally {
      vi.doUnmock("@/lib/scheduler");
      vi.doUnmock("@/lib/backupSchedule");
      env.cleanup();
    }
  });
});
