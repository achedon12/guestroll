import { afterEach, describe, expect, it, vi } from "vitest";
import { isUploadKey, newUploadKey } from "@/lib/uploadKey";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => vi.unstubAllGlobals());

describe("upload keys", () => {
  it("are UUIDs the server accepts, different every time", () => {
    const keys = Array.from({ length: 200 }, newUploadKey);
    for (const key of keys) {
      expect(key).toMatch(UUID_V4);
      expect(isUploadKey(key)).toBe(true);
    }
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("are still made on a page without crypto.randomUUID (http on a LAN)", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => real.getRandomValues(a) });
    expect(typeof (globalThis.crypto as Partial<Crypto>).randomUUID).toBe("undefined");
    const keys = Array.from({ length: 200 }, newUploadKey);
    for (const key of keys) {
      expect(key).toMatch(UUID_V4);
      expect(isUploadKey(key)).toBe(true);
    }
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("refuses what isn't a short opaque token", () => {
    for (const bad of ["", "short", "a".repeat(65), "has space in it 123", "../../../etc/passwd", "' OR '1'='1' --xx", "ключ-ключ-ключ-ключ", "abc\u0000defghijklmnopq"]) {
      expect(isUploadKey(bad)).toBe(false);
    }
    expect(isUploadKey("a".repeat(16))).toBe(true);
    expect(isUploadKey("a".repeat(64))).toBe(true);
  });
});
