import { describe, expect, it } from "vitest";
import {
  arrivalDecision,
  cameraConstraints,
  cameraReducer,
  canRetry,
  failureReason,
  initialCameraState,
  visibleCrop,
  wantsStream,
  type CameraEvent,
  type CameraState,
} from "@/components/capture/liveCamera";

const run = (events: CameraEvent[], from: CameraState = initialCameraState) => events.reduce(cameraReducer, from);

describe("arrivalDecision", () => {
  const ok = { secure: true, hasGetUserMedia: true, prefersApp: false };

  it("opens the camera on https with getUserMedia", () => {
    expect(arrivalDecision(ok)).toBe("start");
  });

  it("falls back without asking on http (a LAN IP), where browsers hide the camera", () => {
    expect(arrivalDecision({ ...ok, secure: false, hasGetUserMedia: false })).toBe("insecure");
  });

  it("falls back on browsers without getUserMedia (old or in-app browsers)", () => {
    expect(arrivalDecision({ ...ok, hasGetUserMedia: false })).toBe("unsupported");
  });

  it("honours the guest's own choice of the camera app before anything else", () => {
    expect(arrivalDecision({ ...ok, prefersApp: true })).toBe("chosen");
    expect(arrivalDecision({ secure: false, hasGetUserMedia: false, prefersApp: true })).toBe("chosen");
  });
});

describe("failureReason", () => {
  const err = (name: string) => Object.assign(new Error("x"), { name });

  it("reads a refusal, a missing camera and a busy camera", () => {
    expect(failureReason(err("NotAllowedError"))).toBe("denied");
    expect(failureReason(err("PermissionDeniedError"))).toBe("denied");
    expect(failureReason(err("SecurityError"))).toBe("denied");
    expect(failureReason(err("NotFoundError"))).toBe("no-camera");
    expect(failureReason(err("OverconstrainedError"))).toBe("no-camera");
    expect(failureReason(err("NotReadableError"))).toBe("busy");
    expect(failureReason(err("TrackStartError"))).toBe("busy");
    expect(failureReason(err("NotSupportedError"))).toBe("unsupported");
  });

  it("treats anything else as a plain failure", () => {
    expect(failureReason(err("TypeError"))).toBe("failed");
    expect(failureReason(err("TimeoutError"))).toBe("failed");
    expect(failureReason(new Error("timeout"))).toBe("failed");
    expect(failureReason(undefined)).toBe("failed");
    expect(failureReason("NotAllowedError")).toBe("failed");
  });
});

describe("cameraReducer", () => {
  it("goes live once the stream gives a picture", () => {
    expect(run([{ type: "start" }, { type: "ready" }])).toEqual({ status: "live" });
  });

  it("falls back on an error while starting or live", () => {
    expect(run([{ type: "start" }, { type: "error", reason: "denied" }])).toEqual({ status: "fallback", reason: "denied" });
    expect(run([{ type: "start" }, { type: "ready" }, { type: "error", reason: "busy" }])).toEqual({ status: "fallback", reason: "busy" });
  });

  it("releases the camera when the page hides, and asks again when it shows", () => {
    const paused = run([{ type: "start" }, { type: "ready" }, { type: "hide" }]);
    expect(paused).toEqual({ status: "paused" });
    expect(wantsStream(paused)).toBe(false);
    expect(cameraReducer(paused, { type: "show" })).toEqual({ status: "starting" });
  });

  it("ignores a late ready or error once the camera is no longer wanted", () => {
    const paused = run([{ type: "start" }, { type: "hide" }]);
    expect(cameraReducer(paused, { type: "ready" })).toBe(paused);
    expect(cameraReducer(paused, { type: "error", reason: "failed" })).toBe(paused);
    const chosen = run([{ type: "start" }, { type: "use-app" }]);
    expect(cameraReducer(chosen, { type: "ready" })).toBe(chosen);
  });

  it("doesn't wake a camera that fell back when the page shows again", () => {
    const fallback = run([{ type: "start" }, { type: "error", reason: "denied" }]);
    expect(cameraReducer(fallback, { type: "show" })).toBe(fallback);
    expect(cameraReducer(fallback, { type: "hide" })).toBe(fallback);
  });

  it("lets the guest switch to the camera app at any time, and back", () => {
    for (const from of [run([{ type: "start" }]), run([{ type: "start" }, { type: "ready" }]), run([{ type: "start" }, { type: "hide" }])]) {
      expect(cameraReducer(from, { type: "use-app" })).toEqual({ status: "fallback", reason: "chosen" });
    }
    expect(run([{ type: "use-app" }, { type: "start" }])).toEqual({ status: "starting" });
  });

  it("doesn't take the camera for a page opened hidden (a background tab), and starts once it shows", () => {
    const hidden = run([{ type: "arrive", hidden: true }]);
    expect(hidden).toEqual({ status: "paused" });
    expect(wantsStream(hidden)).toBe(false);
    expect(cameraReducer(hidden, { type: "show" })).toEqual({ status: "starting" });
    expect(run([{ type: "arrive", hidden: false }])).toEqual({ status: "starting" });
  });

  it("switches sides by starting again from live", () => {
    expect(run([{ type: "start" }, { type: "ready" }, { type: "start" }])).toEqual({ status: "starting" });
  });

  it("stops everything when uploads close", () => {
    expect(run([{ type: "start" }, { type: "ready" }, { type: "stop" }])).toEqual({ status: "idle" });
    expect(wantsStream({ status: "idle" })).toBe(false);
  });
});

describe("canRetry", () => {
  it("offers a retry only where asking again can work", () => {
    expect(canRetry("denied")).toBe(true);
    expect(canRetry("busy")).toBe(true);
    expect(canRetry("failed")).toBe(true);
    expect(canRetry("no-camera")).toBe(true);
    expect(canRetry("insecure")).toBe(false);
    expect(canRetry("unsupported")).toBe(false);
    expect(canRetry("chosen")).toBe(false);
  });
});

describe("visibleCrop", () => {
  it("keeps the centre 3:4 of a landscape frame, as the preview shows it", () => {
    expect(visibleCrop(640, 480)).toEqual({ x: 140, y: 0, width: 360, height: 480 });
    expect(visibleCrop(1920, 1080)).toEqual({ x: 555, y: 0, width: 810, height: 1080 });
  });

  it("keeps the centre 3:4 of a tall portrait frame", () => {
    expect(visibleCrop(1080, 1920)).toEqual({ x: 0, y: 240, width: 1080, height: 1440 });
  });

  it("leaves a frame that is already 3:4 whole", () => {
    expect(visibleCrop(1440, 1920)).toEqual({ x: 0, y: 0, width: 1440, height: 1920 });
  });
});

describe("cameraConstraints", () => {
  it("prefers a camera without requiring one, never asks for sound", () => {
    const c = cameraConstraints("environment");
    expect(c.audio).toBe(false);
    const video = c.video as MediaTrackConstraints;
    expect(video.facingMode).toEqual({ ideal: "environment" });
    expect(JSON.stringify(video)).not.toContain("exact");
  });
});
