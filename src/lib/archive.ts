import "server-only";
import { Readable } from "node:stream";
import { type EntryData, ZipArchive, type ZipEntryData } from "archiver";
import type { EventRow, MessageRow, PhotoRow } from "@/lib/db/schema";
import { audioKey } from "@/lib/messages";
import { storage } from "@/lib/storage";
import { slugify } from "@/lib/security/ids";
import { fileExt, openPhotoStream } from "@/lib/storage/files";

/** The client went away: the ZIP stream was destroyed before it ended. */
export class ArchiveCancelled extends Error {
  constructor() {
    super("download cancelled");
  }
}

/** Key of the token that identifies an entry appended by appendStream(). */
const ENTRY_TOKEN = Symbol("guestroll.entry");

/**
 * Appends a stream and waits until the ZIP has read all of it, so files are
 * opened one after the other. If the ZIP is destroyed first (a cancelled
 * download), the file is closed and this rejects with ArchiveCancelled:
 * waiting for an entry that will never come would keep the file open and the
 * loop pending forever.
 */
export function appendStream(zip: ZipArchive, stream: Readable, data: ZipEntryData): Promise<void> {
  if (zip.destroyed) {
    stream.destroy();
    return Promise.reject(new ArchiveCancelled());
  }
  const token = Symbol(data.name);
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      zip.off("entry", onEntry);
      zip.off("close", onClose);
      stream.off("error", settle);
      if (!error) return resolve();
      stream.destroy();
      reject(error);
    };
    // archiver reports the entry with its name rewritten (`a//b` -> `a/b`,
    // backslashes turned into slashes, a leading `/`, `../` or `c:` dropped),
    // so the name can't identify it. It copies every own property of `data`
    // into the entry it reports, symbols included: a token of our own can.
    const onEntry = (entry: EntryData) => {
      if ((entry as EntryData & { [ENTRY_TOKEN]?: symbol })[ENTRY_TOKEN] === token) settle();
    };
    const onClose = () => settle(new ArchiveCancelled());
    zip.on("entry", onEntry);
    zip.once("close", onClose);
    stream.once("error", settle);
    zip.append(stream, { ...data, [ENTRY_TOKEN]: token } as ZipEntryData);
  });
}

/** `zip.finalize()`, which never settles once the ZIP is destroyed: ArchiveCancelled then. */
export function finalizeArchive(zip: ZipArchive): Promise<void> {
  if (zip.destroyed) return Promise.reject(new ArchiveCancelled());
  return new Promise((resolve, reject) => {
    // A fast reader can take the whole ZIP, and "close" fire, before
    // finalize()'s promise settles: only a ZIP closed before its end was cancelled.
    const onClose = () => (zip.readableEnded ? resolve() : reject(new ArchiveCancelled()));
    zip.once("close", onClose);
    zip
      .finalize()
      .then(resolve, reject)
      .finally(() => zip.off("close", onClose));
  });
}

/** Stops a ZIP whose filling failed; a cancelled download is not worth a log line. */
function stopArchive(zip: ZipArchive, error: unknown) {
  if (!(error instanceof ArchiveCancelled)) console.error("[archive]", error);
  zip.abort();
}

/** `0001-camille-1a2b3c4d.jpg` (or `.mp4`): sorts in the order photos were taken, says who took them. Shared by the ZIP and the cloud export. */
export function photoFileName(index: number, photo: Pick<PhotoRow, "id" | "guestName" | "mediaType">): string {
  const author = slugify(photo.guestName ?? "") || "guest";
  return `${String(index + 1).padStart(4, "0")}-${author}-${photo.id.slice(0, 8)}.${fileExt("original", photo.mediaType)}`;
}

/**
 * One cell of a CSV row: quoted, quotes doubled, and a text a spreadsheet would
 * run as a formula (`=`, `+`, `-`, `@`, a tab or a return first) kept as text
 * with a leading apostrophe. A caption is the guest's words, not the hosts'.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * `captions.csv` beside the photos: the file name each one has in the ZIP, who
 * took it, and its caption, for the approved captions only (what guests could
 * read). Null when none of these photos has one. UTF-8 with a byte order mark,
 * so spreadsheets open accents and emoji right.
 */
export function captionsCsv(rows: PhotoRow[]): string | null {
  const lines = rows.flatMap((photo, i) => (photo.caption && photo.captionStatus === "visible" ? [[photoFileName(i, photo), photo.guestName ?? "", photo.caption].map(csvCell).join(",")] : []));
  if (lines.length === 0) return null;
  return `\ufeff${["file", "name", "caption"].map(csvCell).join(",")}\r\n${lines.join("\r\n")}\r\n`;
}

/**
 * Streams the ZIP as it is built: a 2 GB album never sits in memory, and the
 * download starts immediately. JPEGs and videos are already compressed, so `store` skips
 * a pointless deflate pass. `captions`: add `captions.csv` (see `captionsCsv`).
 */
export function archiveResponse(event: EventRow, rows: PhotoRow[], suffix?: string, captions = false): Response {
  const zip = new ZipArchive({ store: true });
  zip.on("warning", (error: Error) => console.warn("[archive]", error));
  const csv = captions ? captionsCsv(rows) : null;
  // First, so it's there however the photos go: a few kilobytes of text.
  if (csv) zip.append(csv, { name: "captions.csv" });
  // Files are opened one after the other, as the ZIP consumes them: with S3,
  // opening them all at once would hold one HTTP connection per photo.
  void (async () => {
    for (const [i, photo] of rows.entries()) {
      if (zip.destroyed) throw new ArchiveCancelled();
      const opened = await openPhotoStream(event.id, photo.id, "original", photo.mediaType).catch(() => null);
      if (!opened) continue;
      await appendStream(zip, opened.stream, { name: photoFileName(i, photo) });
    }
    await finalizeArchive(zip);
  })().catch((error) => stopArchive(zip, error));

  const filename = `${slugify(event.name) || "photos"}${suffix ? `-${suffix}` : ""}.zip`;
  return new Response(Readable.toWeb(zip) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

/**
 * `guestbook.txt` (UTF-8, one block per message, oldest first) and the voice
 * notes, named so they sort with their text: `003-camille.webm` is message 3.
 */
export function guestbookArchiveResponse(event: EventRow, rows: MessageRow[]): Response {
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.on("warning", (error: Error) => console.warn("[archive]", error));
  const names = rows.map((m, i) => `${String(i + 1).padStart(3, "0")}-${slugify(m.guestName ?? "") || "guest"}`);
  const text = rows
    .map((m, i) => {
      const when = new Date(m.createdAt).toISOString().replace("T", " ").slice(0, 16);
      const audio = m.audioExt ? `\n[voice note: ${names[i]}.${m.audioExt}]` : "";
      return `#${i + 1}  ${m.guestName ?? "—"}  ${when} UTC\n${m.text}${audio}`.trim();
    })
    .join("\n\n----\n\n");
  zip.append(`${event.name}\n\n${text}\n`, { name: "guestbook.txt" });

  void (async () => {
    for (const [i, m] of rows.entries()) {
      if (!m.audioExt) continue;
      if (zip.destroyed) throw new ArchiveCancelled();
      const opened = await storage().open(audioKey(m)).catch(() => null);
      if (!opened) continue;
      await appendStream(zip, opened.stream, { name: `${names[i]}.${m.audioExt}`, store: true });
    }
    await finalizeArchive(zip);
  })().catch((error) => stopArchive(zip, error));

  return new Response(Readable.toWeb(zip) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${slugify(event.name) || "event"}-guestbook.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}
