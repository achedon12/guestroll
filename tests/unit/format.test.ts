import { describe, expect, it } from "vitest";
import { formatBytes, formatNumber } from "@/lib/format";

describe("formatBytes", () => {
  it("keeps sizes under 1024 in bytes", () => {
    expect(formatBytes(0, "en")).toBe("0 B");
    expect(formatBytes(5, "en")).toBe("5 B");
    expect(formatBytes(1023, "en")).toBe("1,023 B");
  });

  it("moves to the next unit at 1024", () => {
    expect(formatBytes(1024, "en")).toBe("1 KB");
    expect(formatBytes(1024 ** 2, "en")).toBe("1 MB");
    expect(formatBytes(1024 ** 3, "en")).toBe("1 GB");
    expect(formatBytes(1024 ** 4, "en")).toBe("1 TB");
  });

  it("shows one decimal under 10, none from 10 up", () => {
    expect(formatBytes(1536, "en")).toBe("1.5 KB");
    expect(formatBytes(9.5 * 1024 ** 2, "en")).toBe("9.5 MB");
    expect(formatBytes(12 * 1024 ** 2, "en")).toBe("12 MB");
    expect(formatBytes(12.4 * 1024 ** 2, "en")).toBe("12 MB");
  });

  it("stops at TB", () => {
    expect(formatBytes(1024 ** 5, "en")).toBe("1,024 TB");
  });

  it("writes the number the locale's way", () => {
    expect(formatBytes(1536, "fr")).toBe("1,5 KB");
    expect(formatBytes(1536, "it")).toBe("1,5 KB");
  });
});

describe("formatNumber", () => {
  it("groups digits the locale's way", () => {
    expect(formatNumber(1234567, "en")).toBe("1,234,567");
    expect(formatNumber(1234567, "it")).toBe("1.234.567");
  });
});
