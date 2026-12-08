import "server-only";
import type { EventRow } from "@/lib/db/schema";
import { mailEnabled } from "@/lib/mail/settings";
import { eventBlurThreshold, toPhotoDto, type PhotoDto } from "@/lib/photos";
import { reactionsOpen, type Viewer } from "@/lib/policy";
import { withReactions } from "@/lib/reactions";
import { activeSouvenirLink, souvenirDelivery, souvenirPassword, souvenirPhotosForPage, souvenirSelection, type SouvenirDelivery } from "./index";

/**
 * The souvenir page's photos as a gallery link sees them: visible ones only,
 * the guests' names and visible captions as the event shows them, the heart
 * counts while the event shows hearts. Never who gave them, never downloads.
 */
export function souvenirPhotoDtos(event: EventRow): PhotoDto[] {
  const asLink = { admin: undefined, guestId: undefined };
  const dtos = souvenirPhotosForPage(event.id).map((p) => ({ ...toPhotoDto(p, asLink, undefined, event), downloads: undefined }));
  return reactionsOpen(event) ? withReactions(dtos) : dtos;
}

export type SouvenirPhotoDto = PhotoDto & { pinned: boolean; source: "auto" | "host" };

/** What the Souvenir tab shows the hosts. */
export interface SouvenirState {
  generatedAt: number | null;
  publishedAt: number | null;
  message: string;
  autoSend: boolean;
  size: number;
  videos: boolean;
  photos: SouvenirPhotoDto[];
  /** The page's link while one is active; its password when it can be read. */
  link: { id: string; token: string; password: string | null; allowDownload: boolean; expiresAt: number | null; views: number } | null;
  delivery: SouvenirDelivery;
  /** An SMTP server is set: the emails leave. Without one they wait in the queue. */
  mailConfigured: boolean;
  collectGuestEmails: boolean;
  /** The publish form's starting values: the event's gallery-link settings. */
  defaults: { includePassword: boolean; allowDownload: boolean; expiresInDays: number };
}

export function souvenirState(event: EventRow, admin: Pick<Viewer, "admin">): SouvenirState {
  const blurryBelow = eventBlurThreshold(event.id);
  const selection = souvenirSelection(event.id);
  const dtos = withReactions(selection.map((s) => toPhotoDto(s.photo, admin, blurryBelow)));
  const link = activeSouvenirLink(event.id);
  return {
    generatedAt: event.souvenirGeneratedAt,
    publishedAt: event.souvenirPublishedAt,
    message: event.souvenirMessage,
    autoSend: event.souvenirAutoSend,
    size: event.souvenirSize,
    videos: event.souvenirVideos,
    photos: dtos.map((dto, i) => ({ ...dto, pinned: selection[i].pinned, source: selection[i].source })),
    link: link ? { id: link.id, token: link.token, password: souvenirPassword(link), allowDownload: link.allowDownload, expiresAt: link.expiresAt, views: link.views } : null,
    delivery: souvenirDelivery(event.id),
    mailConfigured: mailEnabled(),
    collectGuestEmails: event.collectGuestEmails,
    defaults: { includePassword: event.galleryMailIncludesPassword, allowDownload: event.galleryLinkDownload, expiresInDays: event.galleryLinkDays },
  };
}
