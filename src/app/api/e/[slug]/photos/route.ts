import fsp from "node:fs/promises";
import { NextResponse } from "next/server";
import { track } from "@/lib/activity";
import { ensureGuestId, getGuestSession } from "@/lib/auth/session";
import { getViewer } from "@/lib/auth/viewer";
import { config } from "@/lib/config";
import { getEventBySlug } from "@/lib/events";
import { kickFaceIndexing } from "@/lib/faces";
import { apiError, rateLimited, uploadCutOff } from "@/lib/http";
import { ImageQueueFullError, InvalidImageError, processPhoto, type ProcessedPhoto } from "@/lib/images/process";
import { eventFrameLook } from "@/lib/images/frame";
import {
  countGuestPhotos,
  findPhotoByUploadKey,
  insertPhotoOnce,
  listPhotos,
  toPhotoDto,
} from "@/lib/photos";
import { albumShared, canEnterEvent, captionsOpen, guestCaptionStatus, guestNameRequired, reactionsOpen, uploadState, type Viewer } from "@/lib/policy";
import { CAPTION_HEADER, decodeCaptionHeader, parseCaption } from "@/lib/caption";
import { withReactions } from "@/lib/reactions";
import { readChallenges } from "@/lib/challenges";
import type { EventRow, PhotoRow } from "@/lib/db/schema";
import { newId } from "@/lib/security/ids";
import { runNudityQueue } from "@/lib/moderation/queue";
import { limiters, uploadLocks, uploadMemory } from "@/lib/security/limiters";
import {
  BodyTooLargeError,
  clientIp,
  isSameOrigin,
  readBodyCapped,
  type MemoryHold,
} from "@/lib/security/request";
import { storageFull } from "@/lib/storage";
import { eventStorageLimit, eventUsedBytes } from "@/lib/eventStorage";
import { claimStorage } from "@/lib/storageReservations";
import { getSpot, uploadSpotId } from "@/lib/spots";
import { eventMomentRanges, momentCondition, takenFields } from "@/lib/eventMoments";
import { boothDevice, isBooth } from "@/lib/booth";
import { deletePhotoFiles, writePhotoFiles, writeVideoFiles } from "@/lib/storage/files";
import { isUploadKey, UPLOAD_KEY_HEADER } from "@/lib/uploadKey";
import { InvalidVideoError, probeVideo } from "@/lib/video/probe";
import { BadVideoUploadError, isVideoUpload, readVideoUpload, videoSlot, videosReceiving } from "@/lib/video/receive";

// Multipart framing around a single file stays far below this.
const MULTIPART_OVERHEAD = 64 * 1024;

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/e/[slug]/photos">,
) {
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");
  const viewer = await getViewer();
  if (!canEnterEvent(event, viewer)) return apiError("forbidden");

  // Guest endpoint: own photos only, admin or not (admins list through /api/admin).
  const asGuest = { ...viewer, admin: undefined, booth: boothDevice(event, await getGuestSession()) };
  const before =
    Number(new URL(request.url).searchParams.get("before")) || undefined;
  // `scope=all`: the whole shared album, when the hosts share it; otherwise the guest's own photos.
  const shared = new URL(request.url).searchParams.get("scope") === "all" && albumShared(event);
  // `moment`: the photos of one moment of the programme (the shared album's filter).
  const moment = momentCondition(eventMomentRanges(event), new URL(request.url).searchParams.get("moment") ?? undefined);
  const rows = listPhotos(event, { ...asGuest, shared }, { before, moment, limit: 48 });
  const dtos = rows.map((p) => toPhotoDto(p, asGuest, undefined, event));
  return NextResponse.json(
    {
      // Hearts only while the event takes them: with them off, the page shows none.
      photos: reactionsOpen(event) ? withReactions(dtos, asGuest.guestId) : dtos,
      nextCursor: rows.length === 48 ? rows[rows.length - 1].createdAt : null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/e/[slug]/photos">,
) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");

  const session = await getGuestSession();
  const isNewGuest = !session.guestId;
  const guestId = ensureGuestId(session, request, event.id);
  if (typeof guestId !== "string") return rateLimited(guestId.retryAfterMs);
  // Persist the id now: early returns below must not leave the browser without one.
  if (isNewGuest) await session.save();
  const viewer = { ...(await getViewer()), guestId, booth: boothDevice(event, session) };

  const uploadKey = request.headers.get(UPLOAD_KEY_HEADER);
  if (uploadKey !== null && !isUploadKey(uploadKey)) return apiError("bad_request", { idempotencyKey: "invalid" });
  // A resend of a capture already stored (the phone lost the answer): the same photo
  // again, before the lock, the rate limits and the quota, none of which it uses up.
  // Its caption included: a resend never writes over the photo stored the first time
  // (the guest's later edits go through PATCH, see the photo's own route).
  if (uploadKey && canEnterEvent(event, viewer)) {
    const sent = findPhotoByUploadKey(event.id, guestId, uploadKey);
    if (sent) return alreadyStored(sent, viewer, event);
  }

  if (uploadLocks.has(guestId)) return rateLimited(1_000);
  uploadLocks.add(guestId);
  try {
    // The photo booth takes the whole party's photos: no per-guest limit for it.
    const booth = isBooth(event, session);
    // The hosts' storage limit holds for everyone sending from a phone, the booth included.
    const usedBytes = event.maxStorageMb > 0 ? eventUsedBytes(event.id) : 0;
    const state = uploadState(
      event,
      viewer,
      booth ? 0 : countGuestPhotos(event.id, guestId),
      Date.now(),
      usedBytes,
    );
    if (!state.open) {
      return apiError(
        state.reason === "locked"
          ? "forbidden"
          : state.reason === "quota"
            ? "quota_reached"
            : state.reason === "full"
              ? "event_full"
              : "uploads_closed",
      );
    }
    // The hosts want every photo signed: none without the name the guest gave
    // (see the guest route). The photo booth is a shared kiosk, with no one's name.
    if (!booth && guestNameRequired(event) && !session.name) return apiError("name_required");

    const limit = limiters.upload.consume(guestId);
    if (!limit.allowed) return rateLimited(limit.retryAfterMs);
    const ip = clientIp(request);
    for (const check of [
      limiters.uploadPerEvent.consume(event.id),
      ip === "direct" ? null : limiters.uploadPerIp.consume(ip),
    ]) {
      if (check && !check.allowed) return rateLimited(check.retryAfterMs);
    }
    if (await storageFull()) return apiError("storage_full");

    return await accept(request, event, guestId, session, viewer, booth, uploadKey);
  } finally {
    uploadLocks.delete(guestId);
  }
}

async function accept(
  request: Request,
  event: EventRow,
  guestId: string,
  session: Awaited<ReturnType<typeof getGuestSession>>,
  viewer: Viewer,
  booth: boolean,
  uploadKey: string | null,
) {
  if (isVideoUpload(request)) {
    if (!event.allowVideos || booth) return apiError("videos_off");
    const slot = videoSlot();
    if (!slot) return rateLimited(5_000);
    // Each video being received may still write up to the limit: count all of them.
    if (await storageFull(config.maxVideoBytes * videosReceiving())) {
      slot.release();
      return apiError("storage_full");
    }
    try {
      return await receiveVideo(request, event, guestId, session, viewer, uploadKey);
    } finally {
      slot.release();
    }
  }

  const hold = uploadMemory.hold();
  try {
    return await receive(request, event, guestId, session, viewer, hold, uploadKey);
  } finally {
    hold.release();
  }
}

async function receive(
  request: Request,
  event: EventRow,
  guestId: string,
  session: Awaited<ReturnType<typeof getGuestSession>>,
  viewer: Viewer,
  hold: MemoryHold,
  uploadKey: string | null,
) {
  let file: File | null = null;
  let challengeId: string | null = null;
  let caption: ReturnType<typeof parseCaption> = { ok: true, caption: null };
  // The date the phone read from the photo before re-encoding it (see lib/exifDate.ts).
  let taken: string | null = null;
  // Sent without its frame (`unframed=1`): the server draws it, in the page's language
  // (`lang`). Older pages drew the frame on the phone and say nothing: kept as they come.
  let unframed = false;
  let lang: string | null = null;
  try {
    const body = await readBodyCapped(
      request,
      config.maxUploadBytes + MULTIPART_OVERHEAD,
      hold,
    );
    const form = await new Response(body, {
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    }).formData();
    const value = form.get("photo");
    file = value instanceof File ? value : null;
    const picked = form.get("challenge");
    // An unknown or removed challenge is dropped, not an error: the photo matters more than its tag.
    challengeId = readChallenges(event.challenges).some((c) => c.id === picked)
      ? (picked as string)
      : null;
    const written = form.get("caption");
    if (written !== null) caption = typeof written === "string" ? parseCaption(written) : { ok: false, error: "invalid" };
    const exif = form.get("taken");
    taken = typeof exif === "string" ? exif.slice(0, 40) : null;
    unframed = form.get("unframed") === "1";
    const language = form.get("lang");
    lang = typeof language === "string" ? language.slice(0, 16) : null;
  } catch (error) {
    const cutOff = uploadCutOff(error);
    if (cutOff) return cutOff;
    return apiError(
      error instanceof BodyTooLargeError ? "too_large" : "bad_request",
    );
  }
  if (!caption.ok) return apiError("bad_request", { caption: caption.error });
  if (!file || file.size === 0)
    return apiError("bad_request", { photo: "required" });
  if (file.size > config.maxUploadBytes) return apiError("too_large");

  let processed;
  try {
    // The event's frame as it is now: a page loaded before the hosts changed it gets the new one.
    const frame = unframed ? await eventFrameLook(event, lang) : null;
    processed = await processPhoto(Buffer.from(await file.arrayBuffer()), frame);
  } catch (error) {
    if (error instanceof InvalidImageError) return apiError("invalid_image");
    // The guest's queue retries on its own: busy, not broken.
    if (error instanceof ImageQueueFullError) return rateLimited(2_000);
    throw error;
  }

  return await store(event, guestId, session, viewer, processed, challengeId, uploadSpotId(event, new URL(request.url).searchParams.get("at"), session), uploadKey, caption.caption, taken);
}

async function receiveVideo(
  request: Request,
  event: EventRow,
  guestId: string,
  session: Awaited<ReturnType<typeof getGuestSession>>,
  viewer: Viewer,
  uploadKey: string | null,
) {
  // In a header, not the query: a caption has no business in access logs.
  const caption = decodeCaptionHeader(request.headers.get(CAPTION_HEADER));
  if (!caption.ok) return apiError("bad_request", { caption: caption.error });
  let upload;
  try {
    upload = await readVideoUpload(request);
  } catch (error) {
    const cutOff = uploadCutOff(error);
    if (cutOff) return cutOff;
    if (error instanceof BodyTooLargeError) return apiError("too_large");
    if (error instanceof BadVideoUploadError) return apiError("bad_request");
    throw error;
  }
  try {
    let video;
    try {
      video = await probeVideo(upload.path);
    } catch (error) {
      if (error instanceof InvalidVideoError) return apiError("invalid_video");
      throw error;
    }
    // A second of slack: the sound track often runs a little past the picture,
    // and the phone measured the picture.
    if (video.durationMs > config.maxVideoSeconds * 1000 + 1000) return apiError("video_too_long");

    let poster;
    try {
      poster = await processPhoto(upload.poster);
    } catch (error) {
      // The phone drew the poster: an unreadable one means a broken upload, not a bad photo.
      if (error instanceof InvalidImageError) return apiError("invalid_video");
      if (error instanceof ImageQueueFullError) return rateLimited(2_000);
      throw error;
    }

    const url = new URL(request.url);
    const picked = url.searchParams.get("challenge");
    const challengeId = readChallenges(event.challenges).some((c) => c.id === picked) ? picked : null;
    // Checked again with the video's real size, before writing it (see lib/storageReservations.ts).
    const claim = claimStorage(event.id, eventStorageLimit(event), event.maxStorageMb > 0 ? eventUsedBytes(event.id) : 0, upload.bytes);
    if (claim === "full") return apiError("event_full");
    try {
      const id = newId();
      await writeVideoFiles(event.id, id, video.mediaType, poster.files, upload.path);
      let inserted;
      try {
        inserted = insertPhotoOnce({
          id,
          eventId: event.id,
          guestId,
          guestName: event.askGuestName ? (session.name ?? null) : null,
          width: poster.width,
          height: poster.height,
          bytes: upload.bytes,
          mediaType: video.mediaType,
          durationMs: video.durationMs,
          status: event.moderation === "pre" ? "pending" : "visible",
          challengeId,
          spotId: uploadSpotId(event, url.searchParams.get("at"), session),
          uploadKey,
          ...captionFields(event, session, caption.caption),
        });
      } catch (error) {
        await deletePhotoFiles(event.id, id);
        throw error;
      }
      return await created(inserted, id, event, guestId, viewer);
    } finally {
      claim?.release();
    }
  } finally {
    await fsp.rm(upload.path, { force: true });
  }
}

async function store(
  event: EventRow,
  guestId: string,
  session: Awaited<ReturnType<typeof getGuestSession>>,
  viewer: Viewer,
  processed: ProcessedPhoto,
  challengeId: string | null,
  spotId: string | null,
  uploadKey: string | null,
  caption: string | null,
  taken: string | null = null,
) {
  // Checked again with the photo's real size, before writing it (see lib/storageReservations.ts).
  const claim = claimStorage(event.id, eventStorageLimit(event), event.maxStorageMb > 0 ? eventUsedBytes(event.id) : 0, processed.files.original.length);
  if (claim === "full") return apiError("event_full");
  try {
    const id = newId();
    await writePhotoFiles(event.id, id, processed.files, processed.unframed);
    let inserted;
    try {
      inserted = insertPhotoOnce({
        id,
        eventId: event.id,
        guestId,
        guestName: event.askGuestName && !isBooth(event, session) ? (session.name ?? null) : null,
        width: processed.width,
        height: processed.height,
        bytes: processed.files.original.length,
        status: event.moderation === "pre" ? "pending" : "visible",
        unframed: processed.unframed !== null,
        challengeId,
        // Checked again after the files are written: the place may have been deleted meanwhile.
        spotId: spotId && getSpot(event.id, spotId) ? spotId : null,
        uploadKey,
        ...captionFields(event, session, caption),
        // The file's own date first, else the one the phone read before re-encoding it.
        ...takenFields(event, processed.exifDate ?? taken),
        analysis: processed.analysis,
        // The automatic moderation: flags for the hosts, maybe set aside, never refused.
        moderate: event,
      });
    } catch (error) {
      // Don't leave orphan files behind when the row can't be written (event deleted meanwhile).
      await deletePhotoFiles(event.id, id);
      throw error;
    }
    return await created(inserted, id, event, guestId, viewer);
  } finally {
    claim?.release();
  }
}

/**
 * `201` with the new photo, or, when a resend with the same key got its row in
 * first, that photo as `alreadyStored` answers it, and the files just written go.
 */
async function created(inserted: { photo: PhotoRow; created: boolean }, writtenId: string, event: EventRow, guestId: string, viewer: Viewer) {
  if (!inserted.created) {
    await deletePhotoFiles(event.id, writtenId);
    return alreadyStored(inserted.photo, viewer, event);
  }
  track("upload", event.id, guestId);
  if (event.faceSearch && inserted.photo.status === "visible" && !inserted.photo.mediaType) kickFaceIndexing();
  // The nudity check runs after the answer, in the background (lib/moderation/queue.ts).
  if (inserted.photo.nudityCheck === "queued") void runNudityQueue().catch((error) => console.error("[moderation]", error));
  return NextResponse.json({ photo: toPhotoDto(inserted.photo, asUploader(viewer), undefined, event) }, { status: 201 });
}

/** The photo as its guest sees it, even from an admin's browser: the guest page may caption it next. */
const asUploader = (viewer: Viewer): Viewer => ({ ...viewer, admin: undefined });

/**
 * The caption sent with the file, in the event's moderation. Dropped, not
 * refused, where captions are off and from the photo booth (a shared kiosk):
 * the photo matters more than its words, as with an unknown challenge.
 */
function captionFields(event: EventRow, session: Awaited<ReturnType<typeof getGuestSession>>, caption: string | null) {
  if (caption === null || !captionsOpen(event) || boothDevice(event, session)) return {};
  return { caption, captionStatus: guestCaptionStatus(event) };
}

/**
 * The answer to a resend: the photo stored the first time, `200` instead of
 * `201`, nothing counted again. Its caption is the one stored, whatever this
 * resend carried.
 */
function alreadyStored(photo: PhotoRow, viewer: Viewer, event: EventRow) {
  return NextResponse.json({ photo: toPhotoDto(photo, asUploader(viewer), undefined, event) }, { status: 200, headers: { "Idempotent-Replayed": "true" } });
}
