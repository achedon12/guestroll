import "server-only";
import fsp from "node:fs/promises";
import path from "node:path";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db/client";
import { photoBooks, type EventRow, type PhotoBookRow } from "@/lib/db/schema";
import { eventTimeZone } from "@/lib/eventMoments";
import { getEventById } from "@/lib/events";
import { messages as catalog } from "@/lib/i18n/messages";
import { createTranslator, type MessageKey } from "@/lib/i18n/translate";
import { pluralSuffix } from "@/lib/i18n/plural";
import { newId, slugify } from "@/lib/security/ids";
import { storage } from "@/lib/storage";
import { bookKey, photoKey } from "@/lib/storage/files";
import { bookContent } from "./content";
import { readBookOptions, type BookOptions } from "./options";
import { BookCancelled, renderBook, type BookText } from "./render";

export type PhotoBookDto = Pick<PhotoBookRow, "id" | "status" | "done" | "total" | "pages" | "bytes" | "error" | "createdAt" | "finishedAt"> & { options: BookOptions };

export const toPhotoBookDto = (row: PhotoBookRow): PhotoBookDto => ({
  id: row.id,
  status: row.status,
  done: row.done,
  total: row.total,
  pages: row.pages,
  bytes: row.bytes,
  error: row.error,
  createdAt: row.createdAt,
  finishedAt: row.finishedAt,
  options: readBookOptions(row.options),
});

/** Books kept per event: each is a big file, and a new one usually replaces the last. */
export const MAX_BOOKS = 5;

export class TooManyBooks extends Error {}
export class EmptyBook extends Error {}

export function listBooks(eventId: string): PhotoBookRow[] {
  return getDb().select().from(photoBooks).where(eq(photoBooks.eventId, eventId)).orderBy(desc(photoBooks.createdAt)).all();
}

export function getBook(eventId: string, id: string): PhotoBookRow | undefined {
  return getDb().select().from(photoBooks).where(and(eq(photoBooks.eventId, eventId), eq(photoBooks.id, id))).get();
}

/**
 * Queues a book. Its photos are counted now, so an empty selection is refused
 * at once rather than failing in the background.
 */
export function startBook(event: EventRow, options: BookOptions): PhotoBookRow {
  if (listBooks(event.id).length >= MAX_BOOKS) throw new TooManyBooks();
  const { total } = bookContent(event, { ...options, guestbook: false });
  if (total === 0) throw new EmptyBook();
  const row = getDb().insert(photoBooks).values({ id: newId(), eventId: event.id, options: JSON.stringify(options), total, createdAt: Date.now() }).returning().get();
  void runBooks();
  return row;
}

const globalForBooks = globalThis as unknown as { guestrollBookRun?: Promise<void>; guestrollBookRecovered?: boolean; guestrollBookCancelled?: Set<string> };
const cancelled = () => (globalForBooks.guestrollBookCancelled ??= new Set());

/** Removes the book and its file; one being written stops at its next photo. */
export async function deleteBook(book: PhotoBookRow): Promise<void> {
  cancelled().add(book.id);
  getDb().delete(photoBooks).where(eq(photoBooks.id, book.id)).run();
  await storage().delete(bookKey(book.eventId, book.id)).catch(() => {});
}

/** `album-julie-thomas-a4.pdf`. */
export function bookFileName(event: Pick<EventRow, "name">, book: PhotoBookRow): string {
  return `book-${slugify(event.name) || "event"}-${readBookOptions(book.options).format}.pdf`;
}

/** The temporary file a book is written to: in the data folder, cleaned by `cleanTempFiles` if a crash leaves it. */
const tempFile = (id: string) => path.join(/*turbopackIgnore: true*/ config.dataDir, `.photobook-${id}.tmp`);

/**
 * Writes the queued books, one after the other: each holds the processor for a
 * while, two at once would only make both slower. A call while a run is going
 * returns that run, which also picks up what was queued since.
 */
export function runBooks(): Promise<void> {
  globalForBooks.guestrollBookRun ??= drain().finally(() => {
    globalForBooks.guestrollBookRun = undefined;
  });
  return globalForBooks.guestrollBookRun;
}

async function drain(): Promise<void> {
  // A book cut short by a restart was left `running`: it starts again, once per process.
  if (!globalForBooks.guestrollBookRecovered) {
    globalForBooks.guestrollBookRecovered = true;
    getDb().update(photoBooks).set({ status: "pending", done: 0 }).where(eq(photoBooks.status, "running")).run();
  }
  for (;;) {
    const job = getDb().select().from(photoBooks).where(eq(photoBooks.status, "pending")).orderBy(asc(photoBooks.createdAt)).limit(1).get();
    if (!job) return;
    await runOne(job);
  }
}

function bookText(event: EventRow, options: BookOptions): BookText {
  const locale = options.locale;
  const translator = createTranslator(catalog[locale]);
  const t = (key: string, vars?: Record<string, string | number>) => translator(key as MessageKey, vars);
  const timeZone = eventTimeZone(event);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone });
  const day = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone });
  const dayOf = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
  const count = (key: string, n: number) => t(`${key}${pluralSuffix(locale, n)}`, { n: n.toLocaleString(locale) });
  return {
    title: event.name,
    date: event.eventDate ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${event.eventDate}T00:00:00Z`)) : null,
    count: "",
    otherMoment: t("admin.book.pdf.otherMoment"),
    guestbook: t("admin.book.pdf.guestbook"),
    // Times only ("22:30 – 02:00" reads past midnight on its own); the day too when the
    // moment starts on another one than the event's date. The last, open moment: its start alone.
    momentTime: ({ from, to, open }) => {
      const range = open ? time.format(from) : `${time.format(from)} – ${time.format(to)}`;
      return !event.eventDate || dayOf(from) === event.eventDate ? range : `${day.format(from)}, ${range}`;
    },
    sectionCount: (n) => count("admin.book.pdf.photos", n),
  };
}

async function runOne(job: PhotoBookRow): Promise<void> {
  const update = (values: Partial<PhotoBookRow>) => getDb().update(photoBooks).set(values).where(eq(photoBooks.id, job.id)).run();
  const event = getEventById(job.eventId);
  if (!event) return void update({ status: "failed", error: "Event deleted", finishedAt: Date.now() });
  const options = readBookOptions(job.options);
  const content = bookContent(event, options);
  update({ status: "running", done: 0, total: content.total, error: null });
  const file = tempFile(job.id);
  let last = 0;
  try {
    const text = { ...bookText(event, options) };
    text.count = text.sectionCount(content.total);
    const result = await renderBook({
      title: event.name,
      accent: event.accentColor,
      content,
      options,
      text,
      file,
      readPhoto: (id) => storage().read(photoKey(event.id, id, "original")),
      onProgress: (done) => {
        // A few writes a second at most: the admin polls, the database needn't hear every photo.
        if (Date.now() - last < 400 && done < content.total) return;
        last = Date.now();
        update({ done });
      },
      cancelled: () => cancelled().has(job.id),
    });
    if (cancelled().has(job.id)) throw new BookCancelled();
    await storage().putFile(bookKey(event.id, job.id), file, "application/pdf");
    // Deleted while it was being stored: the file goes too.
    if (!getBook(event.id, job.id)) {
      await storage().delete(bookKey(event.id, job.id)).catch(() => {});
      return;
    }
    update({ status: "done", done: content.total, pages: result.pages, bytes: result.bytes, finishedAt: Date.now() });
  } catch (error) {
    if (!(error instanceof BookCancelled)) {
      console.error("[book]", error);
      update({ status: "failed", error: (error as Error).message.slice(0, 300), finishedAt: Date.now() });
    }
  } finally {
    cancelled().delete(job.id);
    await fsp.rm(file, { force: true });
  }
}

/** For the event page: the books, the moments to choose from, whether one is being written. */
export function hasActiveBook(eventId: string): boolean {
  return getDb().select({ id: photoBooks.id }).from(photoBooks).where(and(eq(photoBooks.eventId, eventId), inArray(photoBooks.status, ["pending", "running"]))).get() !== undefined;
}
