/**
 * The live camera's decisions, kept free of React and of the DOM so they can be
 * tested on their own: when to open the camera, what a failure means, and which
 * state the page is in. `useLiveCamera` wires them to the browser.
 *
 * The rule throughout: the guest is never stuck. Whatever goes wrong, the page
 * falls back to the shutter that opens the phone's camera app, the flow every
 * browser supports.
 */

/** Why the page shows the camera-app shutter instead of the live camera. */
export type FallbackReason =
  /** The guest (or the browser, remembered from an earlier "Block") refused camera access. */
  | "denied"
  /** Plain http on something else than localhost: browsers only open cameras on https. */
  | "insecure"
  /** No `getUserMedia` at all: an old browser or an in-app browser that leaves it out. */
  | "unsupported"
  /** The device has no camera, or none matching. */
  | "no-camera"
  /** Another app holds the camera, or the system refused to start it. */
  | "busy"
  /** Anything else: no picture after a while, an unknown error. */
  | "failed"
  /** The guest picked the camera app themselves. */
  | "chosen";

export type Facing = "environment" | "user";

export type CameraState =
  /** Before the page runs any script (server render), or while uploads are closed. */
  | { status: "idle" }
  /** Asking for the camera: the permission prompt may be on screen. */
  | { status: "starting" }
  | { status: "live" }
  /** The page is hidden (other tab, phone locked, camera app open): the camera is released. */
  | { status: "paused" }
  | { status: "fallback"; reason: FallbackReason };

export type CameraEvent =
  /** The page opened (or uploads opened again) and the camera may start: paused at once when the page is hidden. */
  | { type: "arrive"; hidden: boolean }
  | { type: "start" }
  | { type: "ready" }
  | { type: "error"; reason: FallbackReason }
  | { type: "hide" }
  | { type: "show" }
  | { type: "use-app" }
  | { type: "stop" };

export const initialCameraState: CameraState = { status: "idle" };

/**
 * One transition. Events that make no sense in a state leave it unchanged (the
 * same object), so a late `ready` from a stream opened before the guest left
 * can't bring a dead camera back.
 */
export function cameraReducer(state: CameraState, event: CameraEvent): CameraState {
  switch (event.type) {
    case "arrive":
      // A page opened in a background tab doesn't take the camera: it waits to be shown.
      return event.hidden ? { status: "paused" } : { status: "starting" };
    case "start":
      // From anywhere: the first start, "Try again" after a failure, a switch between front and back.
      return { status: "starting" };
    case "ready":
      return state.status === "starting" ? { status: "live" } : state;
    case "error":
      // An error is only news while the camera is wanted.
      return state.status === "starting" || state.status === "live" ? { status: "fallback", reason: event.reason } : state;
    case "hide":
      return state.status === "starting" || state.status === "live" ? { status: "paused" } : state;
    case "show":
      return state.status === "paused" ? { status: "starting" } : state;
    case "use-app":
      return { status: "fallback", reason: "chosen" };
    case "stop":
      return state.status === "idle" ? state : { status: "idle" };
  }
}

/** True in the states where the camera is, or is about to be, in use. */
export function wantsStream(state: CameraState): boolean {
  return state.status === "starting" || state.status === "live";
}

export interface CameraEnvironment {
  /** `window.isSecureContext`: https, or http on localhost. */
  secure: boolean;
  /** `navigator.mediaDevices?.getUserMedia` exists. */
  hasGetUserMedia: boolean;
  /** The guest chose the camera app on an earlier visit to this event. */
  prefersApp: boolean;
}

/**
 * What to do on arrival: open the camera, or fall back straight away without
 * asking for anything. A choice the guest made is honoured first; on http,
 * browsers hide `getUserMedia` altogether, so "insecure" is the useful message.
 */
export function arrivalDecision(env: CameraEnvironment): "start" | FallbackReason {
  if (env.prefersApp) return "chosen";
  if (!env.secure) return "insecure";
  if (!env.hasGetUserMedia) return "unsupported";
  return "start";
}

/**
 * Reads a `getUserMedia` (or `play`) failure. The names are the standard
 * DOMException ones, plus the older Chrome and Firefox spellings still seen on
 * some devices.
 */
export function failureReason(error: unknown): FallbackReason {
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "no-camera";
    // A browser (or embedded view) with getUserMedia but no way to grant it: asking again won't help.
    case "NotSupportedError":
      return "unsupported";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "busy";
    default:
      return "failed";
  }
}

/** A guest can ask again after these; "insecure" and "unsupported" won't change by retrying. */
export function canRetry(reason: FallbackReason): boolean {
  return reason !== "insecure" && reason !== "unsupported" && reason !== "chosen";
}

/**
 * What the page asks for. `ideal`, never `exact`: a laptop has no rear camera,
 * and an exact constraint would fail where any camera will do. The resolution
 * matches what the upload keeps (3200 px on the long side): asking for more
 * only costs the phone memory and battery.
 */
export function cameraConstraints(facing: Facing): MediaStreamConstraints {
  return { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 3200 }, height: { ideal: 2400 } } };
}

/** How long a stream may stay without a picture before the page gives up on it. */
export const FIRST_FRAME_TIMEOUT_MS = 8_000;

/** Width over height of the preview box: portrait 3:4, the shape of a phone camera's photos. */
export const PREVIEW_ASPECT = 3 / 4;

/**
 * The part of a `width`×`height` frame the preview shows with `object-fit:
 * cover` in a box of `aspect` (width over height), centred: the photo is what
 * the guest saw, not the wider frame around it.
 */
export function visibleCrop(width: number, height: number, aspect = PREVIEW_ASPECT): { x: number; y: number; width: number; height: number } {
  if (width / height > aspect) {
    const w = Math.round(height * aspect);
    return { x: Math.round((width - w) / 2), y: 0, width: w, height };
  }
  const h = Math.round(width / aspect);
  return { x: 0, y: Math.round((height - h) / 2), width, height: h };
}

/** JPEG quality of a shot: high, since the upload queue compresses it once more. */
export const SHOT_QUALITY = 0.95;

/** Remembers, per event, that the guest prefers the phone's camera app. */
export const appPreferenceKey = (slug: string) => `guestroll:camera-app:${slug}`;
