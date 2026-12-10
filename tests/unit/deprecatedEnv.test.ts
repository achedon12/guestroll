import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDeprecatedEnv, applyDeprecatedVariables, DEPRECATED_VARIABLES, removalVersion, type DeprecatedVariable } from "@/lib/deprecatedEnv";

const RENAMED: DeprecatedVariable = { name: "GUESTROLL_TEST_OLD", replacement: "GUESTROLL_TEST_NEW", since: "1.2.0" };
const DROPPED: DeprecatedVariable = { name: "GUESTROLL_TEST_GONE", since: "1.3.0", hint: "set GUESTROLL_TEST_OTHER instead." };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (globalThis as { guestrollDeprecatedEnvApplied?: boolean }).guestrollDeprecatedEnvApplied;
});

describe("removalVersion", () => {
  it("is the next major version", () => {
    expect(removalVersion("1.2.0")).toBe("2.0.0");
    expect(removalVersion("1.0.0")).toBe("2.0.0");
    expect(removalVersion("v2.4.1")).toBe("3.0.0");
    expect(removalVersion("0.11.0")).toBe("1.0.0");
  });

  it("falls back to words for something that isn't a version", () => {
    expect(removalVersion("soon")).toBe("the next major version");
  });
});

describe("applyDeprecatedVariables", () => {
  it("reads a renamed variable under its old name, with a warning", () => {
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_OLD: "42" };
    const warnings = applyDeprecatedVariables(env, [RENAMED]);
    expect(env.GUESTROLL_TEST_NEW).toBe("42");
    expect(warnings).toEqual([
      "[config] GUESTROLL_TEST_OLD is deprecated since 1.2.0: rename it GUESTROLL_TEST_NEW. It is read as GUESTROLL_TEST_NEW until 2.0.0 removes it.",
    ]);
  });

  it("keeps the new name when both are set, and says the old one is ignored", () => {
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_OLD: "1", GUESTROLL_TEST_NEW: "2" };
    const warnings = applyDeprecatedVariables(env, [RENAMED]);
    expect(env.GUESTROLL_TEST_NEW).toBe("2");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("GUESTROLL_TEST_OLD is deprecated since 1.2.0 and ignored: GUESTROLL_TEST_NEW is set too");
    expect(warnings[0]).toContain("2.0.0");
  });

  it("treats a blank new name as unset", () => {
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_OLD: "on", GUESTROLL_TEST_NEW: "  " };
    applyDeprecatedVariables(env, [RENAMED]);
    expect(env.GUESTROLL_TEST_NEW).toBe("on");
  });

  it("says nothing about an old name that is unset or blank", () => {
    expect(applyDeprecatedVariables({}, [RENAMED, DROPPED])).toEqual([]);
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_OLD: " ", GUESTROLL_TEST_GONE: "" };
    expect(applyDeprecatedVariables(env, [RENAMED, DROPPED])).toEqual([]);
    expect(env.GUESTROLL_TEST_NEW).toBeUndefined();
  });

  it("warns about a variable removed without a replacement, with its hint", () => {
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_GONE: "true" };
    expect(applyDeprecatedVariables(env, [DROPPED])).toEqual([
      "[config] GUESTROLL_TEST_GONE is deprecated since 1.3.0 and will be removed in 2.0.0: set GUESTROLL_TEST_OTHER instead.",
    ]);
    expect(applyDeprecatedVariables(env, [{ name: "GUESTROLL_TEST_GONE", since: "1.3.0" }])).toEqual([
      "[config] GUESTROLL_TEST_GONE is deprecated since 1.3.0 and will be removed in 2.0.0.",
    ]);
  });

  it("copies the value as written, spaces included, for config.ts to read as usual", () => {
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_OLD: " 25 " };
    applyDeprecatedVariables(env, [RENAMED]);
    expect(env.GUESTROLL_TEST_NEW).toBe(" 25 ");
  });

  it("gives one warning per deprecated variable found, in the list's order", () => {
    const env: Record<string, string | undefined> = { GUESTROLL_TEST_OLD: "1", GUESTROLL_TEST_GONE: "1" };
    const warnings = applyDeprecatedVariables(env, [RENAMED, DROPPED]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("GUESTROLL_TEST_OLD");
    expect(warnings[1]).toContain("GUESTROLL_TEST_GONE");
  });
});

describe("DEPRECATED_VARIABLES", () => {
  it("names each variable once, never as its own replacement, with a version", () => {
    const names = DEPRECATED_VARIABLES.map((variable) => variable.name);
    expect(new Set(names).size).toBe(names.length);
    for (const variable of DEPRECATED_VARIABLES) {
      expect(variable.replacement).not.toBe(variable.name);
      expect(variable.since).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});

describe("applyDeprecatedEnv", () => {
  it("runs once per process, so a second bundle doesn't see both names set", () => {
    const warn = vi.fn();
    applyDeprecatedEnv(warn);
    applyDeprecatedEnv(warn);
    // The real list is empty today: nothing to say, and nothing said twice.
    expect(warn).toHaveBeenCalledTimes(0);
    expect((globalThis as { guestrollDeprecatedEnvApplied?: boolean }).guestrollDeprecatedEnvApplied).toBe(true);
  });
});
