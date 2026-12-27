import { describe, expect, it } from "vitest";
import { HELD_RETRY_MS, heldRetryDue, isHeld } from "@/components/upload/uploadFailure";
import { PERMANENT } from "@/components/upload/useUploadQueue";

describe("upload failures the hosts can lift", () => {
  it("keeps the saved copy when uploads are closed or the guest's limit is reached", () => {
    // Removed from the phone, a photo taken offline would be lost even if the hosts reopen.
    for (const code of ["uploads_closed", "quota_reached"]) {
      expect(isHeld(code)).toBe(true);
      expect(PERMANENT.has(code)).toBe(false);
    }
  });

  it("still drops refusals that never change, and retries the rest", () => {
    for (const code of ["too_large", "invalid_image", "video_too_long", "forbidden", "not_found"]) {
      expect(PERMANENT.has(code)).toBe(true);
      expect(isHeld(code)).toBe(false);
    }
    for (const code of ["generic", "offline", "rate_limited", undefined]) expect(isHeld(code)).toBe(false);
  });

  it("tries held files again at most once a minute", () => {
    const refused = 1_000_000;
    expect(heldRetryDue(0, refused)).toBe(true);
    expect(heldRetryDue(refused, refused + 5_000)).toBe(false);
    expect(heldRetryDue(refused, refused + HELD_RETRY_MS - 1)).toBe(false);
    expect(heldRetryDue(refused, refused + HELD_RETRY_MS)).toBe(true);
  });
});
