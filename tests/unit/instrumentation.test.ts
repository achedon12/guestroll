import { afterEach, describe, expect, it, vi } from "vitest";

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
});
