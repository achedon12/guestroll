import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { bookFileName, deleteBook, getBook } from "@/lib/book";
import { signalDownload } from "@/lib/downloadSignal";
import { apiError, requireEventAdmin } from "@/lib/http";
import { storage } from "@/lib/storage";
import { bookKey } from "@/lib/storage/files";

type Context = RouteContext<"/api/admin/events/[id]/books/[bookId]">;
const ID = /^[0-9a-f-]{36}$/;

/** The finished PDF, streamed from storage (a big book never sits in memory). `?dl=`: see `signalDownload`. */
export async function GET(request: Request, { params }: Context) {
  const { id, bookId } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return signalDownload(request, denied);
  const book = ID.test(bookId) ? getBook(event.id, bookId) : undefined;
  if (!book || book.status !== "done") return signalDownload(request, apiError("not_found"));
  const opened = await storage().open(bookKey(event.id, book.id));
  if (!opened) return signalDownload(request, apiError("not_found"));
  const response = new Response(Readable.toWeb(opened.stream) as ReadableStream, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(opened.size),
      "Content-Disposition": `attachment; filename="${bookFileName(event, book)}"`,
      "Cache-Control": "private, no-store",
    },
  });
  return signalDownload(request, response);
}

/** Deletes the book and its file; one still being written stops. */
export async function DELETE(request: Request, { params }: Context) {
  const { id, bookId } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;
  const book = ID.test(bookId) ? getBook(event.id, bookId) : undefined;
  if (!book) return apiError("not_found");
  await deleteBook(book);
  return NextResponse.json({ ok: true });
}
