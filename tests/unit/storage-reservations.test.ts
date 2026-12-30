import { describe, expect, it } from "vitest";
import { reserveStorage, reservedStorage } from "@/lib/storageReservations";

const MB = 1024 * 1024;

describe("storage reservations", () => {
  it("hold nothing without a limit", () => {
    expect(reserveStorage("no-limit", null, 0, 25 * MB)).toBeNull();
    expect(reservedStorage("no-limit")).toBe(0);
  });

  it("let one upload through, then hold the next ones while they could reach the limit", () => {
    const first = reserveStorage("e1", 10 * MB, 5 * MB, 25 * MB);
    expect(first).not.toBe("busy");
    expect(reservedStorage("e1")).toBe(25 * MB);
    // 5 MB stored + 25 MB in flight reach the 10 MB limit: retry later.
    expect(reserveStorage("e1", 10 * MB, 5 * MB, 25 * MB)).toBe("busy");
    (first as { release(): void }).release();
    expect(reservedStorage("e1")).toBe(0);
    expect(reserveStorage("e1", 10 * MB, 5 * MB, 25 * MB)).not.toBe("busy");
  });

  it("allow uploads side by side while far from the limit", () => {
    const a = reserveStorage("e2", 1024 * MB, 0, 25 * MB);
    const b = reserveStorage("e2", 1024 * MB, 0, 25 * MB);
    expect(a).not.toBe("busy");
    expect(b).not.toBe("busy");
    expect(reservedStorage("e2")).toBe(50 * MB);
    (a as { release(): void }).release();
    (a as { release(): void }).release();
    expect(reservedStorage("e2")).toBe(25 * MB);
    (b as { release(): void }).release();
    expect(reservedStorage("e2")).toBe(0);
  });
});
