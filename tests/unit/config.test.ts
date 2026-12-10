import { afterEach, describe, expect, it, vi } from "vitest";
import { bool, int } from "@/lib/config";

const NAME = "GUESTROLL_TEST_INT";

/** int() on NAME set to `raw` (undefined: unset). */
function read(raw: string | undefined, fallback = 7, min?: number, max?: number): number {
  vi.stubEnv(NAME, raw);
  return int(NAME, fallback, min, max);
}

afterEach(() => vi.unstubAllEnvs());

describe("int (integer settings)", () => {
  it("reads whole numbers, with spaces around and an optional sign", () => {
    expect(read("25")).toBe(25);
    expect(read("0")).toBe(0);
    expect(read(" 42 ")).toBe(42);
    expect(read("\t12\n")).toBe(12);
    expect(read("+5")).toBe(5);
    expect(read("007")).toBe(7);
    expect(Object.is(read("-0"), 0)).toBe(true);
    expect(read("-3", 7, -10)).toBe(-3);
  });

  it("keeps the default when unset, empty or blank", () => {
    expect(read(undefined)).toBe(7);
    expect(read("")).toBe(7);
    expect(read("   ")).toBe(7);
  });

  it.each(["1e3", "3abc", "25MB", "2.5", "1.0", "0x10", "1_000", "1 000", "- 5", "--5", "abc", "Infinity", "NaN", "１２"])(
    'refuses "%s" instead of reading part of it',
    (raw) => {
      expect(() => read(raw)).toThrow(`${NAME} must be an integer >= 0 (got "${raw}")`);
    },
  );

  it("refuses negative values below the minimum", () => {
    expect(() => read("-1")).toThrow(`${NAME} must be an integer >= 0 (got "-1")`);
    expect(() => read("0", 7, 1)).toThrow(`${NAME} must be an integer >= 1 (got "0")`);
  });

  it("accepts both bounds and refuses values out of range", () => {
    expect(read("1", 3, 1, 8)).toBe(1);
    expect(read("8", 3, 1, 8)).toBe(8);
    expect(() => read("9", 3, 1, 8)).toThrow(`${NAME} must be an integer between 1 and 8 (got "9")`);
    expect(() => read("0", 3, 1, 8)).toThrow(`${NAME} must be an integer between 1 and 8 (got "0")`);
  });

  it("refuses numbers too large to be exact", () => {
    expect(read(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => read("9007199254740993")).toThrow(NAME);
    expect(() => read("1".repeat(400))).toThrow(NAME);
  });

  it("stops the configuration from loading on an invalid value", async () => {
    vi.resetModules();
    vi.stubEnv("MAX_UPLOAD_MB", "25MB");
    await expect(import("@/lib/config")).rejects.toThrow('MAX_UPLOAD_MB must be an integer >= 1 (got "25MB")');
    vi.resetModules();
    vi.stubEnv("MAX_UPLOAD_MB", " 30 ");
    expect((await import("@/lib/config")).config.maxUploadBytes).toBe(30 * 1024 * 1024);
  });
});

describe("LIBRARY_ALLOW_LAN and LIBRARY_ALLOW_LOOPBACK", () => {
  it("let the library sync reach the LAN but not the loopback by default, and both can change", async () => {
    vi.resetModules();
    vi.stubEnv("LIBRARY_ALLOW_LAN", "");
    vi.stubEnv("LIBRARY_ALLOW_LOOPBACK", "");
    expect((await import("@/lib/config")).config).toMatchObject({ libraryAllowLan: true, libraryAllowLoopback: false });
    vi.resetModules();
    vi.stubEnv("LIBRARY_ALLOW_LAN", "false");
    vi.stubEnv("LIBRARY_ALLOW_LOOPBACK", "true");
    expect((await import("@/lib/config")).config).toMatchObject({ libraryAllowLan: false, libraryAllowLoopback: true });
  });
});

describe("ADMIN_EMAIL", () => {
  it("is trimmed and lowercased: the owner may sign in with it", async () => {
    vi.resetModules();
    vi.stubEnv("ADMIN_EMAIL", "  Host@Example.COM ");
    expect((await import("@/lib/config")).config.adminEmail).toBe("host@example.com");
    vi.resetModules();
    vi.stubEnv("ADMIN_EMAIL", "   ");
    expect((await import("@/lib/config")).config.adminEmail).toBe("");
  });

  it("is ignored, as if unset, with one warning when it isn't an email address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const raw of ["host", "host@", "host@example", "a b@example.com"]) {
      vi.resetModules();
      delete (globalThis as { guestrollEmailWarned?: unknown }).guestrollEmailWarned;
      vi.stubEnv("ADMIN_EMAIL", raw);
      expect((await import("@/lib/config")).config.adminEmail).toBe("");
      expect(warn).toHaveBeenLastCalledWith(`[config] ADMIN_EMAIL must be an email address (got "${raw}"): ignored, as if unset (no sign-in address, no alerts to it).`);
    }
    // Once per value: another bundle loading the module doesn't repeat it.
    const calls = warn.mock.calls.length;
    vi.resetModules();
    await import("@/lib/config");
    expect(warn.mock.calls.length).toBe(calls);
    warn.mockRestore();
  });
});

describe("bool (switches)", () => {
  const SWITCH = "GUESTROLL_TEST_BOOL";
  const readBool = (raw: string | undefined, fallback = false): boolean => {
    vi.stubEnv(SWITCH, raw);
    return bool(SWITCH, fallback);
  };

  it.each(["true", "1", "yes", "on", "TRUE", "On", " yes "])('reads "%s" as on', (raw) => {
    expect(readBool(raw, false)).toBe(true);
  });

  it.each(["false", "0", "no", "off", "FALSE", "Off", " no "])('reads "%s" as off', (raw) => {
    expect(readBool(raw, true)).toBe(false);
  });

  it("keeps the default when unset, empty or blank", () => {
    expect(readBool(undefined, true)).toBe(true);
    expect(readBool("", true)).toBe(true);
    expect(readBool("   ", false)).toBe(false);
  });

  it.each(["ture", "enabled", "2", "y", "n", "nope", "true please", "-1"])('refuses "%s" instead of reading it as off', (raw) => {
    expect(() => readBool(raw)).toThrow(`${SWITCH} must be true or false (also 1/0, yes/no, on/off; got "${raw}")`);
  });

  it("stops the configuration from loading on a typo in a real switch", async () => {
    vi.resetModules();
    vi.stubEnv("TRUST_PROXY", "ture");
    await expect(import("@/lib/config")).rejects.toThrow('TRUST_PROXY must be true or false (also 1/0, yes/no, on/off; got "ture")');
  });
});
