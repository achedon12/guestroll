/**
 * Every access decision about events and photos, as pure functions.
 * Routes ask this module and never re-derive a rule inline, so the security
 * model is readable in one place and covered by `tests/policy.test.ts`.
 */

export type PhotoVariant = "thumb" | "display" | "original";

/**
 * What a viewer asks of a photo: one of its files, or `play`, watching a video.
 * `play` streams the video as filmed (there is no smaller copy: the server never
 * re-encodes), yet is granted like `display`: whoever may see a video's poster
 * may watch it, gallery links without downloads and shared albums included.
 * Refusing would leave them a still image of a video. `original` stays the
 * download, and keeps its own stricter rule.
 */
export type MediaAccess = PhotoVariant | "play";

export interface PolicyEvent {
  id: string;
  accessCodeHash: string | null;
  uploadsOpen: boolean;
  uploadsCloseAt: number | null;
  maxPhotosPerGuest: number;
  /** Most the guests may send, in MB; 0 or absent for no limit (see lib/eventStorage.ts). */
  maxStorageMb?: number;
  /** Absent means `off`: callers that predate the shared album keep the private one. */
  sharedAlbum?: "off" | "during" | "after";
  endedAt?: number | null;
  /** Absent means on: hearts follow the shared album unless the hosts turn them off. */
  guestReactions?: boolean;
  /** Absent means on: guests write captions unless the hosts turn them off. */
  guestCaptions?: boolean;
  /** Absent means on: guests delete what they sent unless the hosts turn it off. */
  guestDeletion?: boolean;
  /** "Find my photos" turned on by the hosts. Absent means off. */
  faceSearch?: boolean;
}

export interface PolicyPhoto {
  eventId: string;
  guestId: string;
  status: "visible" | "pending" | "hidden";
  favorite?: boolean;
  /** Set for a video; only videos can be played. */
  mediaType?: string | null;
  /**
   * In the event's souvenir album (not taken out by the hosts). Read by the
   * caller only for a viewer holding a souvenir link; absent means no.
   */
  inSouvenir?: boolean;
  /**
   * One of the photos of the event's open "photo of the night" vote, or the
   * closed vote's winner (see `isVotePhoto`). Looked up by the caller only for
   * a viewer nothing else lets see the photo; absent means no.
   */
  inVote?: boolean;
}

export interface CaptionPhoto extends PolicyPhoto {
  caption: string | null;
  captionStatus: "visible" | "pending" | "hidden" | null;
  /** The hosts wrote it: like a caption they hid or removed, the guest can't change it. */
  captionByHost?: boolean;
}

/** A gallery link this browser unlocked with its password (still active). */
export interface ShareGrant {
  shareId: string;
  eventId: string;
  allowDownload: boolean;
  /** Limited to the photos the hosts marked as favorites. */
  favoritesOnly: boolean;
  /** The souvenir album's link: limited to the hosts' selection. Absent means a plain gallery link. */
  souvenir?: boolean;
}

/**
 * What one gallery link shows: visible photos, only the favorites if it says
 * so, only the souvenir album's photos for the souvenir link.
 */
export function shareShows(grant: Pick<ShareGrant, "favoritesOnly" | "souvenir">, photo: Pick<PolicyPhoto, "status" | "favorite" | "inSouvenir">): boolean {
  if (photo.status !== "visible") return false;
  if (grant.souvenir) return photo.inSouvenir === true;
  return !grant.favoritesOnly || photo.favorite === true;
}

/** Whether one of the viewer's links to this event is a souvenir link: the caller then looks up `inSouvenir`. */
export function holdsSouvenirLink(eventId: string, viewer: Pick<Viewer, "shares">): boolean {
  return viewer.shares?.some((s) => s.eventId === eventId && s.souvenir === true) ?? false;
}

/** Which events a signed-in admin manages: owners all of them, organizers their own. */
export type AdminScope = { all: true } | { all: false; eventIds: readonly string[] };

export interface Viewer {
  admin?: AdminScope;
  guestId?: string;
  unlocked: readonly string[];
  shares?: readonly ShareGrant[];
  /**
   * This browser is, or was, the photo booth of the event at hand (set by that
   * event's routes, see `boothDevice`): it never writes captions.
   */
  booth?: boolean;
}

export function isEventAdmin(eventId: string, viewer: Pick<Viewer, "admin">): boolean {
  const scope = viewer.admin;
  return Boolean(scope && (scope.all || scope.eventIds.includes(eventId)));
}

/**
 * The pictures of the hosts' custom guest page (its background, its invitation
 * card). They're the page's decoration, not guests' photos, and show wherever
 * the page does: through the event's link to anyone who has it, as the event's
 * name and logo, the access-code screen included; through a gallery link only
 * once that link is unlocked, as the gallery's title. Nobody sees them while the
 * custom page is off, except its hosts, previewing it.
 */
export function canViewPageImage(event: { id: string; enabled: boolean }, viewer: Pick<Viewer, "admin">, via: "event" | "share-open" | "share-locked"): boolean {
  if (isEventAdmin(event.id, viewer)) return true;
  return event.enabled && via !== "share-locked";
}

const sharesFor = (event: PolicyEvent, viewer: Viewer) => viewer.shares?.filter((s) => s.eventId === event.id) ?? [];

/**
 * Entering always requires the event in the guest cookie, even without an access
 * code: the guest page joins it automatically on first visit. A copied media URL
 * is therefore useless in a browser that never opened the event page itself.
 */
export function canEnterEvent(event: PolicyEvent, viewer: Viewer): boolean {
  return isEventAdmin(event.id, viewer) || viewer.unlocked.includes(event.id);
}

/** Events without an access code are joined just by opening their page. */
export const canJoinFreely = (event: PolicyEvent): boolean => event.accessCodeHash === null;

export type UploadState = { open: true } | { open: false; reason: "closed" | "full" | "quota" | "locked" };

/**
 * `usedBytes`: what the event already stores (see lib/eventStorage.ts), checked
 * against its storage limit. A file is refused once the limit is reached, so the
 * last one accepted may take the event a little past it.
 */
export function uploadState(event: PolicyEvent, viewer: Viewer, uploadedByGuest: number, now = Date.now(), usedBytes = 0): UploadState {
  if (!canEnterEvent(event, viewer)) return { open: false, reason: "locked" };
  if (!event.uploadsOpen || (event.uploadsCloseAt !== null && now >= event.uploadsCloseAt)) {
    return { open: false, reason: "closed" };
  }
  if (event.maxStorageMb && event.maxStorageMb > 0 && usedBytes >= event.maxStorageMb * 1024 * 1024) {
    return { open: false, reason: "full" };
  }
  if (event.maxPhotosPerGuest > 0 && uploadedByGuest >= event.maxPhotosPerGuest) {
    return { open: false, reason: "quota" };
  }
  return { open: true };
}

/**
 * Whether the hosts let guests see each other's photos right now: `during` from
 * the start, `after` once the event has ended (ended by hand or by the scheduler,
 * or past its closing time).
 */
export function albumShared(event: PolicyEvent, now = Date.now()): boolean {
  if (event.sharedAlbum === "during") return true;
  if (event.sharedAlbum !== "after") return false;
  return (event.endedAt ?? null) !== null || (event.uploadsCloseAt !== null && now >= event.uploadsCloseAt);
}

/**
 * Guests see the photos they took themselves (pending moderation included,
 * hidden ones excluded), and, when the hosts share the album, the others' visible
 * ones. The rest of the album is the hosts': the
 * event's admins see everything, and a gallery link the admin created (unlocked with
 * its password) shows the visible photos, originals only if it allows downloads.
 */
export function canViewPhoto(event: PolicyEvent, photo: PolicyPhoto, viewer: Viewer, variant: MediaAccess): boolean {
  if (photo.eventId !== event.id) return false;
  if (variant === "play" && !photo.mediaType) return false;
  if (isEventAdmin(event.id, viewer)) return true;
  // Several links to one event can be unlocked in one browser: any of them may grant the photo.
  if (sharesFor(event, viewer).some((s) => shareShows(s, photo) && (variant !== "original" || s.allowDownload))) return true;
  if (!canEnterEvent(event, viewer) || photo.status === "hidden") return false;
  if (viewer.guestId !== undefined && photo.guestId === viewer.guestId) return true;
  // The hosts put it to the vote: every guest of the event sees it to vote, as a
  // still (the vote takes photos only), never the original. Published only.
  if (photo.inVote === true && photo.status === "visible" && (variant === "thumb" || variant === "display")) return true;
  // A shared album shows the others' visible photos, never their originals: downloading
  // full-size copies of everyone's photos stays the hosts' and gallery links' business.
  return albumShared(event) && photo.status === "visible" && variant !== "original";
}

/**
 * Whether guests can put hearts on photos right now: only while the album is
 * shared (hearts are about the others' photos), and unless the hosts turned them
 * off. Closed uploads don't close them: people browse the album afterwards.
 */
export function reactionsOpen(event: PolicyEvent, now = Date.now()): boolean {
  return event.guestReactions !== false && albumShared(event, now);
}

/**
 * A heart, set or taken back, by a guest of the event: their own guest session
 * with the event joined, on a visible photo of that event (their own photos
 * included). Never through a gallery link (read-only visitors), never as an
 * admin (the hosts have favorites), never on a pending or hidden photo.
 */
export function canReact(event: PolicyEvent, photo: PolicyPhoto, viewer: Viewer, now = Date.now()): boolean {
  if (photo.eventId !== event.id || photo.status !== "visible") return false;
  if (viewer.guestId === undefined || !viewer.unlocked.includes(event.id)) return false;
  return reactionsOpen(event, now);
}

/**
 * Whether a guest must give a name before sending anything (photo, video,
 * guestbook message). Only while the event asks for names at all: with names
 * off, nothing is signed, so nothing can be required.
 */
export function guestNameRequired(event: { askGuestName: boolean; requireGuestName?: boolean }): boolean {
  return event.askGuestName && event.requireGuestName === true;
}

/**
 * Whether guests can delete the photos and videos they sent. Off, what was sent
 * stays in the album until the hosts remove it (shared tablets, playful friends):
 * the event's admins can always delete.
 */
export function guestDeletionOpen(event: Pick<PolicyEvent, "guestDeletion">): boolean {
  return event.guestDeletion !== false;
}

/** Whether guests can write captions, and read them. Off, captions are the hosts' alone. */
export function captionsOpen(event: Pick<PolicyEvent, "guestCaptions">): boolean {
  return event.guestCaptions !== false;
}

/**
 * Whether a viewer reads a photo's caption, for a photo the caller already lets
 * them see. The event's admins read every caption, whatever its state. Guests
 * and gallery links read the visible ones while captions are on; the guest who
 * wrote one also reads it while it waits for the hosts. A hidden caption is
 * the hosts' alone, its author's included.
 */
export function canReadCaption(event: Pick<PolicyEvent, "id" | "guestCaptions">, photo: CaptionPhoto, viewer: Pick<Viewer, "admin" | "guestId">): boolean {
  if (photo.eventId !== event.id || photo.caption === null || photo.captionStatus === null) return false;
  if (isEventAdmin(event.id, viewer)) return true;
  if (!captionsOpen(event) || photo.captionStatus === "hidden") return false;
  if (photo.captionStatus === "visible") return true;
  return viewer.guestId !== undefined && photo.guestId === viewer.guestId;
}

export type CaptionWrite = "ok" | "not_found" | "forbidden" | "captions_off" | "caption_locked";

/**
 * Whether a guest may write, change or remove the caption of a photo: their own
 * (the one answer for "not yours" and "no such photo": ids can't be probed),
 * not hidden by the hosts, while captions are on. A caption the hosts hid,
 * removed or wrote stays as they left it. The caller checks the guest joined
 * the event.
 */
export function captionWrite(event: Pick<PolicyEvent, "id" | "guestCaptions">, photo: CaptionPhoto, viewer: Pick<Viewer, "guestId" | "booth">): CaptionWrite {
  if (photo.eventId !== event.id || viewer.guestId === undefined || photo.guestId !== viewer.guestId || photo.status === "hidden") return "not_found";
  // A shared kiosk: whoever stands in front of it next isn't the one who took the photo.
  if (viewer.booth) return "forbidden";
  if (!captionsOpen(event)) return "captions_off";
  return photo.captionStatus === "hidden" || photo.captionByHost === true ? "caption_locked" : "ok";
}

/**
 * The state of a caption a guest writes: it waits for the hosts when photos do,
 * and always once uploads are closed or the event has ended. The album lives on
 * (shared, through gallery links) while nobody watches the review any more: a
 * late change shows only once the hosts approve it.
 */
export function guestCaptionStatus(
  event: Pick<PolicyEvent, "uploadsOpen" | "uploadsCloseAt" | "endedAt"> & { moderation?: "post" | "pre" },
  now = Date.now(),
): "visible" | "pending" {
  if (event.moderation === "pre") return "pending";
  const closed = !event.uploadsOpen || (event.uploadsCloseAt !== null && now >= event.uploadsCloseAt) || (event.endedAt ?? null) !== null;
  return closed ? "pending" : "visible";
}

/** The instance's side of "find my photos": FACE_SEARCH, and how long prints outlive the event. */
export interface FaceSearchInstance {
  enabled: boolean;
  keepDays: number;
}

const DAY = 86_400_000;

/** When the prints of an event's photos go: `keepDays` after it ended. Null while it hasn't. */
export function facePrintsExpireAt(event: Pick<PolicyEvent, "endedAt">, keepDays: number): number | null {
  return (event.endedAt ?? null) === null ? null : event.endedAt! + keepDays * DAY;
}

/**
 * Whether the server computes and keeps prints of this event's photos now:
 * the instance allows it, the hosts turned it on, guests can ever see each
 * other's photos (with a private album nobody could find anything but their
 * own photos: nothing is analysed), and the prints haven't expired. Whenever
 * this turns false, the prints are deleted (see lib/faces).
 */
export function faceIndexing(event: PolicyEvent, instance: FaceSearchInstance, now = Date.now()): boolean {
  if (!instance.enabled || event.faceSearch !== true || (event.sharedAlbum ?? "off") === "off") return false;
  const expires = facePrintsExpireAt(event, instance.keepDays);
  return expires === null || now < expires;
}

/** Whether guests can look for themselves right now: indexing, and the album shared (with `after`, once the event ended). */
export function faceSearchOpen(event: PolicyEvent, instance: FaceSearchInstance, now = Date.now()): boolean {
  return faceIndexing(event, instance, now) && albumShared(event, now);
}

/**
 * A search, by a guest of the event: their own session with the event
 * joined, never the photo booth (a shared kiosk: whoever stands in front of it
 * isn't its owner), never as an admin or through a gallery link. What it finds
 * is then filtered by `canViewPhoto` like any other listing, visible photos only.
 */
export function canSearchFaces(event: PolicyEvent, viewer: Viewer, instance: FaceSearchInstance, now = Date.now()): boolean {
  if (viewer.guestId === undefined || !viewer.unlocked.includes(event.id) || viewer.booth) return false;
  return faceSearchOpen(event, instance, now);
}

/** A photo a face search may show this guest: visible (never pending, even their own), a photo (not a video), and theirs to see. */
export function faceResultVisible(event: PolicyEvent, photo: PolicyPhoto, viewer: Viewer): boolean {
  return photo.status === "visible" && !photo.mediaType && canViewPhoto(event, photo, { ...viewer, admin: undefined, shares: undefined }, "display");
}

/** Album ZIP: the admin, or a gallery link that allows downloads (its ZIP holds what the link shows). */
export function canDownloadAlbum(event: PolicyEvent, viewer: Viewer, grant?: ShareGrant): boolean {
  if (isEventAdmin(event.id, viewer)) return true;
  return grant ? grant.eventId === event.id && grant.allowDownload && sharesFor(event, viewer).some((s) => s.shareId === grant.shareId) : false;
}
