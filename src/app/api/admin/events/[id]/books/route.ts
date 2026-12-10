import { NextResponse } from "next/server";
import { EmptyBook, listBooks, startBook, toPhotoBookDto, TooManyBooks } from "@/lib/book";
import { parseBookOptions } from "@/lib/book/options";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { getLocale } from "@/lib/i18n/server";

type Context = RouteContext<"/api/admin/events/[id]/books">;

/** The event's photo books, newest first, with their progress: the card polls it while one is written. */
export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json({ books: listBooks(event.id).map(toPhotoBookDto) }, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * Queues a book (see `BookOptions`): `202` with it, written in the background.
 * `not_found`: the selection holds no photo; `rate_limited`: the event already keeps `MAX_BOOKS`.
 */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parseBookOptions(json.body, await getLocale());
  if (!parsed.ok) return apiError("bad_request", { [parsed.error]: "invalid" });
  try {
    return NextResponse.json({ book: toPhotoBookDto(startBook(event, parsed.value)) }, { status: 202 });
  } catch (error) {
    if (error instanceof EmptyBook) return apiError("not_found");
    if (error instanceof TooManyBooks) return apiError("rate_limited");
    throw error;
  }
}
