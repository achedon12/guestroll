import { MAX_CHALLENGE_LENGTH, MAX_CHALLENGES } from "@/lib/challenges";
import { MAX_STORAGE_MB } from "@/lib/constants";
import type { MessageKey } from "@/lib/i18n/translate";

/**
 * The event form's message for each field `parseEventInput` can refuse. The API
 * keeps its English details for scripts (docs/api.md); the admin shows these,
 * in the host's language. Each field has one rule set, so one message each.
 */
export const EVENT_FIELD_ERRORS = {
  body: "admin.fieldErrors.invalid",
  name: "admin.fieldErrors.name",
  description: "admin.fieldErrors.description",
  eventDate: "admin.fieldErrors.eventDate",
  accentColor: "admin.fieldErrors.accentColor",
  accessCode: "admin.fieldErrors.accessCode",
  uploadsCloseAt: "admin.fieldErrors.uploadsCloseAt",
  maxPhotosPerGuest: "admin.fieldErrors.maxPhotosPerGuest",
  maxStorageMb: "admin.fieldErrors.maxStorageMb",
  galleryLinkDays: "admin.fieldErrors.galleryLinkDays",
  challenges: "admin.fieldErrors.challenges",
  // Switches, lists and objects the form fills itself: only a bug sends a bad one.
  uploadsOpen: "admin.fieldErrors.invalid",
  askGuestName: "admin.fieldErrors.invalid",
  requireGuestName: "admin.fieldErrors.invalid",
  collectGuestEmails: "admin.fieldErrors.invalid",
  notifyAdminSummary: "admin.fieldErrors.invalid",
  emailGuestsGallery: "admin.fieldErrors.invalid",
  galleryLinkDownload: "admin.fieldErrors.invalid",
  galleryMailIncludesPassword: "admin.fieldErrors.invalid",
  galleryLinkFavorites: "admin.fieldErrors.invalid",
  guestbookEnabled: "admin.fieldErrors.invalid",
  guestbookVoice: "admin.fieldErrors.invalid",
  guestbookInGallery: "admin.fieldErrors.invalid",
  guestReactions: "admin.fieldErrors.invalid",
  guestCaptions: "admin.fieldErrors.invalid",
  guestDeletion: "admin.fieldErrors.invalid",
  captureFilters: "admin.fieldErrors.invalid",
  liveCamera: "admin.fieldErrors.invalid",
  allowVideos: "admin.fieldErrors.invalid",
  moderation: "admin.fieldErrors.invalid",
  sharedAlbum: "admin.fieldErrors.invalid",
  captureMode: "admin.fieldErrors.invalid",
  frame: "admin.fieldErrors.invalid",
  defaultLocale: "admin.fieldErrors.invalid",
  wallStyle: "admin.fieldErrors.invalid",
  qrStyle: "admin.fieldErrors.invalid",
  guestPage: "admin.fieldErrors.invalid",
} as const satisfies Record<string, MessageKey>;

/** The fields with a message slot in the form; a refusal of any other is said in the save bar. */
export const SHOWN_EVENT_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "description",
  "eventDate",
  "accentColor",
  "accessCode",
  "uploadsCloseAt",
  "maxPhotosPerGuest",
  "maxStorageMb",
  "galleryLinkDays",
  "challenges",
]);

export function eventFieldErrorKey(field: string): MessageKey {
  return (EVENT_FIELD_ERRORS as Record<string, MessageKey>)[field] ?? "admin.fieldErrors.invalid";
}

const wholeIn = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

/**
 * What the form can tell before sending, by the server's own rules: most
 * mistakes then never leave the page. The server stays the authority.
 */
export function checkEventForm(form: {
  name: string;
  description: string;
  accessCode: string;
  removeCode: boolean;
  maxPhotosPerGuest: number;
  maxStorageMb: number;
  galleryLinkDays: number;
  challenges: { label: string }[];
}): string[] {
  const fields: string[] = [];
  const name = form.name.trim();
  if (name.length < 2 || name.length > 80) fields.push("name");
  if (form.description.length > 500) fields.push("description");
  if (!form.removeCode && form.accessCode && (form.accessCode.trim().length < 6 || form.accessCode.length > 64)) fields.push("accessCode");
  if (!wholeIn(form.maxPhotosPerGuest, 10_000)) fields.push("maxPhotosPerGuest");
  if (!wholeIn(form.maxStorageMb, MAX_STORAGE_MB)) fields.push("maxStorageMb");
  if (!wholeIn(form.galleryLinkDays, 3650)) fields.push("galleryLinkDays");
  // Counted as the server counts them: control characters stripped, then trimmed.
  const labels = form.challenges.map((c) => c.label.replace(/[\u0000-\u001f\u007f]/g, "").trim()).filter(Boolean);
  if (labels.length > MAX_CHALLENGES || labels.some((label) => label.length > MAX_CHALLENGE_LENGTH)) fields.push("challenges");
  return fields;
}
