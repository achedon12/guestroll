import { describe, expect, it } from "vitest";
import { compareVersions } from "@/lib/version";

describe("compareVersions", () => {
  it("finds equal versions equal", () => {
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
  });

  it("compares major, then minor, then patch, as numbers", () => {
    expect(compareVersions("2.0.0", "1.9.9")).toBe(1);
    expect(compareVersions("3.0.0", "1.0.0")).toBe(1);
    expect(compareVersions("1.3.0", "1.2.9")).toBe(1);
    expect(compareVersions("1.2.4", "1.2.3")).toBe(1);
    expect(compareVersions("1.2.3", "1.2.4")).toBe(-1);
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
  });

  it("ignores a leading v", () => {
    expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
    expect(compareVersions("1.2.3", "v1.2.4")).toBe(-1);
  });

  it("reads missing parts as 0", () => {
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("1", "1.0.0")).toBe(0);
    expect(compareVersions("1.2", "1.2.1")).toBe(-1);
    expect(compareVersions("1.2.0", "1.2")).toBe(0);
    expect(compareVersions("1.2.1", "1.2")).toBe(1);
  });

  it("puts a pre-release before its release", () => {
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.0-rc.1")).toBe(1);
    expect(compareVersions("1.0.1-rc.1", "1.0.0")).toBe(1);
  });

  it("orders two pre-releases as Semantic Versioning does", () => {
    // The precedence example of https://semver.org/spec/v2.0.0.html
    const order = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
    for (let i = 0; i < order.length - 1; i++) {
      expect(compareVersions(order[i], order[i + 1]), `${order[i]} < ${order[i + 1]}`).toBe(-1);
      expect(compareVersions(order[i + 1], order[i]), `${order[i + 1]} > ${order[i]}`).toBe(1);
    }
    expect(compareVersions("1.0.0-rc.1", "1.0.0-rc.1")).toBe(0);
  });
});
