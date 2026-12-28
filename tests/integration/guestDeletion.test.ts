import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

describe("guests deleting their photos", () => {
  it("is allowed for new events, told to the guest page, and copied with the event's other settings", async () => {
    const events = await import("@/lib/events");
    const event = events.createEvent({ name: "Party" });
    expect(event.guestDeletion).toBe(true);
    expect(events.toPublicEvent(event).deletion).toBe(true);

    const locked = events.updateEvent(event.id, { guestDeletion: false })!;
    expect(locked.guestDeletion).toBe(false);
    expect(events.toPublicEvent(locked).deletion).toBe(false);
    expect(events.toAdminEvent(locked).guestDeletion).toBe(false);

    const copy = await events.duplicateEvent(locked, "Next year");
    expect(copy.guestDeletion).toBe(false);
  });
});
