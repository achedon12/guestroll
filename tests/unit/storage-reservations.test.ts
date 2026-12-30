import { describe, expect, it } from "vitest";
import { claimStorage, reservedStorage } from "@/lib/storageReservations";

const MB = 1024 * 1024;
const release = (claim: ReturnType<typeof claimStorage>) => (claim as { release(): void }).release();

describe("storage claims", () => {
  it("hold nothing without a limit", () => {
    expect(claimStorage("no-limit", null, 1e15, 5 * MB)).toBeNull();
    expect(reservedStorage("no-limit")).toBe(0);
  });

  it("refuse a file once the event stores its limit", () => {
    expect(claimStorage("e1", 10 * MB, 10 * MB, 1)).toBe("full");
    expect(reservedStorage("e1")).toBe(0);
  });

  it("count the files being written, so two at once can't both pass the last room", () => {
    // 9 MB stored under a 10 MB limit: the first 3 MB file goes through, past the limit.
    const first = claimStorage("e2", 10 * MB, 9 * MB, 3 * MB);
    expect(first).not.toBe("full");
    expect(reservedStorage("e2")).toBe(3 * MB);
    // Its row isn't in yet: the second one sees it anyway.
    expect(claimStorage("e2", 10 * MB, 9 * MB, 3 * MB)).toBe("full");
    release(first);
    release(first);
    expect(reservedStorage("e2")).toBe(0);
  });

  it("let files side by side while there is room", () => {
    const a = claimStorage("e3", 100 * MB, 0, 5 * MB);
    const b = claimStorage("e3", 100 * MB, 0, 5 * MB);
    expect(a).not.toBe("full");
    expect(b).not.toBe("full");
    expect(reservedStorage("e3")).toBe(10 * MB);
    release(a);
    release(b);
    expect(reservedStorage("e3")).toBe(0);
  });
});
