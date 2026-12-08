/**
 * One key per photo or video taken, sent with every attempt to upload it. A
 * phone that loses the answer (locked screen, a venue's 4G dropping) sends the
 * same capture again; the server recognises the key and answers with the photo
 * it already has instead of storing a second copy. Shared by the browser (which
 * makes keys) and the server (which checks them).
 */

export const UPLOAD_KEY_HEADER = "Idempotency-Key";

// A UUID is 36 characters. Long enough to be unguessable, short enough for an index.
const FORMAT = /^[A-Za-z0-9_-]{16,64}$/;

export const isUploadKey = (value: string): boolean => FORMAT.test(value);

/**
 * A random UUID v4. `crypto.randomUUID` only exists on secure pages, and a
 * guest on a LAN instance served over http still needs a key:
 * `getRandomValues` works everywhere.
 */
export function newUploadKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
