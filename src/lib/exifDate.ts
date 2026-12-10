// Shared by server and browser code: no env reads, no Node imports here.
import { zonedToInstant } from "./moments";

/**
 * When a photo was taken, from its EXIF: `DateTimeOriginal` (or
 * `DateTimeDigitized`), with `OffsetTimeOriginal` when the camera wrote one.
 * Read on the guest's phone before the photo is re-encoded (which drops every
 * EXIF field, GPS included): only this date leaves the phone. The server
 * reads it itself from files it receives untouched.
 */

/** How much of a file is read for its EXIF: JPEG puts it first, HEIC in its first item. */
export const EXIF_SCAN_BYTES = 256 * 1024;

const TAG_EXIF_IFD = 0x8769;
const TAG_DATE_ORIGINAL = 0x9003;
const TAG_DATE_DIGITIZED = 0x9004;
const TAG_OFFSET_ORIGINAL = 0x9011;
const TAG_OFFSET_DIGITIZED = 0x9012;

/** `2026-06-20T15:04:05`, or with its offset `2026-06-20T15:04:05+02:00`. */
const TAKEN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})([+-]\d{2}:\d{2})?$/;

function findTiff(bytes: Uint8Array): number {
  // "Exif\0\0" then a TIFF header ("II*\0" or "MM\0*"): the same in a JPEG's APP1 and a HEIC's Exif item.
  for (let i = 0; i + 10 <= bytes.length; i++) {
    if (bytes[i] !== 0x45 || bytes[i + 1] !== 0x78 || bytes[i + 2] !== 0x69 || bytes[i + 3] !== 0x66 || bytes[i + 4] !== 0 || bytes[i + 5] !== 0) continue;
    const t = i + 6;
    if ((bytes[t] === 0x49 && bytes[t + 1] === 0x49 && bytes[t + 2] === 0x2a && bytes[t + 3] === 0) || (bytes[t] === 0x4d && bytes[t + 1] === 0x4d && bytes[t + 2] === 0 && bytes[t + 3] === 0x2a)) return t;
  }
  // A bare TIFF block (what some decoders hand over as "the EXIF").
  if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 0x2a)) return 0;
  return -1;
}

/** The EXIF date of a file's first bytes (or of a raw EXIF block), in the format of `TAKEN`; null without one. */
export function readExifDate(bytes: Uint8Array): string | null {
  const start = findTiff(bytes);
  if (start < 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.byteLength - start);
  const little = bytes[start] === 0x49;
  const u16 = (at: number) => (at + 2 <= view.byteLength ? view.getUint16(at, little) : -1);
  const u32 = (at: number) => (at + 4 <= view.byteLength ? view.getUint32(at, little) : -1);

  function readIfd(offset: number): Map<number, string | number> {
    const tags = new Map<number, string | number>();
    const count = u16(offset);
    if (count < 0 || count > 500) return tags;
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      const tag = u16(entry);
      const type = u16(entry + 2);
      const n = u32(entry + 4);
      if (tag < 0 || type < 0 || n < 0) break;
      if (type === 4 || type === 13) tags.set(tag, u32(entry + 8));
      else if (type === 2 && n > 0 && n < 64) {
        const at = n <= 4 ? entry + 8 : u32(entry + 8);
        if (at < 0 || at + n > view.byteLength) continue;
        let text = "";
        for (let k = 0; k < n; k++) {
          const c = view.getUint8(at + k);
          if (c === 0) break;
          text += String.fromCharCode(c);
        }
        tags.set(tag, text.trim());
      }
    }
    return tags;
  }

  const ifd0 = readIfd(u32(4));
  const exifAt = ifd0.get(TAG_EXIF_IFD);
  if (typeof exifAt !== "number" || exifAt <= 0) return null;
  const exif = readIfd(exifAt);
  for (const [dateTag, offsetTag] of [
    [TAG_DATE_ORIGINAL, TAG_OFFSET_ORIGINAL],
    [TAG_DATE_DIGITIZED, TAG_OFFSET_DIGITIZED],
  ]) {
    const date = exif.get(dateTag);
    const m = typeof date === "string" ? /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(date) : null;
    if (!m) continue;
    const offset = exif.get(offsetTag);
    const zone = typeof offset === "string" && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : "";
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${zone}`;
  }
  return null;
}

/** Cameras with a dead clock write 1970 or 2000-01-01; nothing before this is believed. */
const EARLIEST = Date.UTC(2005, 0, 1);
/** A phone's clock a little ahead of the server's is fine; a photo from the future isn't. */
const CLOCK_SKEW_MS = 10 * 60_000;

/**
 * The instant an EXIF date names, or null when it can't be trusted: malformed,
 * before 2005, or later than the upload. `takenLocal` is the date as written
 * when it had no offset: it was read in `timeZone`, and can be read again.
 */
export function resolveTakenAt(value: unknown, uploadedAt: number, timeZone: string): { takenAt: number; takenLocal: string | null } | null {
  if (typeof value !== "string") return null;
  const m = TAKEN.exec(value.trim());
  if (!m) return null;
  const [, local, offset] = m;
  let at: number | null;
  if (offset) {
    const sign = offset[0] === "-" ? -1 : 1;
    const minutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6));
    const wall = zonedToInstant(local, "UTC");
    at = wall === null || minutes > 14 * 60 ? null : wall - sign * minutes * 60_000;
  } else {
    at = zonedToInstant(local, timeZone);
  }
  if (at === null || at < EARLIEST || at > uploadedAt + CLOCK_SKEW_MS) return null;
  return { takenAt: at, takenLocal: offset ? null : local };
}
