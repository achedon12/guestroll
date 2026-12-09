import { describe, expect, it } from "vitest";
import { readExifDate, resolveTakenAt } from "@/lib/exifDate";

/** A JPEG's first bytes with an APP1 EXIF holding the given Exif-IFD text tags, in either byte order. */
function exifJpeg(tags: Record<number, string>, little = true): Uint8Array {
  const entries = Object.entries(tags).map(([tag, text]) => ({ tag: Number(tag), data: Buffer.from(`${text}\0`, "latin1") }));
  const u16 = (n: number) => {
    const b = Buffer.alloc(2);
    if (little) b.writeUInt16LE(n);
    else b.writeUInt16BE(n);
    return b;
  };
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    if (little) b.writeUInt32LE(n);
    else b.writeUInt32BE(n);
    return b;
  };
  // TIFF header (8), IFD0 with one entry pointing at the Exif IFD (2 + 12 + 4), then the Exif IFD and its values.
  const exifAt = 8 + 2 + 12 + 4;
  const valuesAt = exifAt + 2 + entries.length * 12 + 4;
  let offset = valuesAt;
  const exifEntries: Buffer[] = [];
  const values: Buffer[] = [];
  for (const e of entries) {
    exifEntries.push(Buffer.concat([u16(e.tag), u16(2), u32(e.data.length), e.data.length <= 4 ? Buffer.concat([e.data, Buffer.alloc(4 - e.data.length)]) : u32(offset)]));
    if (e.data.length > 4) {
      values.push(e.data);
      offset += e.data.length;
    }
  }
  const tiff = Buffer.concat([
    Buffer.from(little ? "II" : "MM", "latin1"),
    u16(42),
    u32(8),
    u16(1),
    Buffer.concat([u16(0x8769), u16(4), u32(1), u32(exifAt)]),
    u32(0),
    u16(entries.length),
    ...exifEntries,
    u32(0),
    ...values,
  ]);
  const app1 = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(app1.length + 2);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), length, app1, Buffer.from([0xff, 0xd9])]));
}

describe("EXIF date", () => {
  it("reads DateTimeOriginal, with its offset when the camera wrote one, in both byte orders", () => {
    expect(readExifDate(exifJpeg({ 0x9003: "2026:06:20 15:04:05" }))).toBe("2026-06-20T15:04:05");
    expect(readExifDate(exifJpeg({ 0x9003: "2026:06:20 15:04:05", 0x9011: "+02:00" }, false))).toBe("2026-06-20T15:04:05+02:00");
    // Without the original, the digitized date.
    expect(readExifDate(exifJpeg({ 0x9004: "2026:06:20 16:00:00" }))).toBe("2026-06-20T16:00:00");
  });

  it("finds nothing in a file without one, or a broken one", () => {
    expect(readExifDate(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(readExifDate(exifJpeg({ 0x9003: "sometime" }))).toBeNull();
    const cut = exifJpeg({ 0x9003: "2026:06:20 15:04:05" }).slice(0, 30);
    expect(readExifDate(cut)).toBeNull();
  });

  it("trusts a date only when it is plausible, and reads it in the event's zone without an offset", () => {
    const upload = Date.parse("2026-06-20T20:00:00Z");
    expect(resolveTakenAt("2026-06-20T15:04:05", upload, "Europe/Paris")).toEqual({ takenAt: Date.parse("2026-06-20T13:04:05Z"), takenLocal: "2026-06-20T15:04:05" });
    // With its own offset: an exact instant, nothing to read again later.
    expect(resolveTakenAt("2026-06-20T15:04:05-04:00", upload, "Europe/Paris")).toEqual({ takenAt: Date.parse("2026-06-20T19:04:05Z"), takenLocal: null });
    // After the upload (a clock set wrong), before 2005 (a dead clock), or not a date: the upload time stands in.
    expect(resolveTakenAt("2026-06-21T10:00:00", upload, "Europe/Paris")).toBeNull();
    expect(resolveTakenAt("2000-01-01T00:00:00", upload, "UTC")).toBeNull();
    expect(resolveTakenAt("yesterday", upload, "UTC")).toBeNull();
    expect(resolveTakenAt(42, upload, "UTC")).toBeNull();
    expect(resolveTakenAt("2026-06-20T15:04:05+99:00", upload, "UTC")).toBeNull();
  });
});
