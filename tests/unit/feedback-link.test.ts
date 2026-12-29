import { describe, expect, it } from "vitest";
import { FEEDBACK_URL } from "@/lib/support";

/**
 * The feedback link of the support card: a plain https link to the project's
 * own discussion, never an address that would receive data from the instance.
 */
describe("FEEDBACK_URL", () => {
  it("points at a discussion of the Guestroll repository, without query or fragment", () => {
    const url = new URL(FEEDBACK_URL);
    expect(url.protocol).toBe("https:");
    expect(url.hostname).toBe("github.com");
    expect(url.pathname).toMatch(/^\/achedon12\/guestroll\/discussions\/\d+$/);
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
  });
});
