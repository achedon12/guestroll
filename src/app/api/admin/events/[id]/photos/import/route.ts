import { NextResponse } from "next/server";
import { requireEventAdmin } from "@/lib/http";
import { toPhotoDto } from "@/lib/photos";
import { readImportForm, storeImport } from "@/lib/photoImport";

/**
 * The hosts add photos themselves, typically the photographer's: one file per
 * request (the browser sends them in turn), published at once, outside guest
 * quotas and closing times, credited to `credit`.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/events/[id]/photos/import">) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;

  const form = await readImportForm(request);
  if (!form.ok) return form.response;
  // One pseudo-guest per admin account: their imports group together in stats and the ZIP names.
  const stored = await storeImport(event, form.file, { guestId: `host:${admin.id}`, guestName: form.credit || admin.name || null, trusted: true });
  if (!stored.ok) return stored.response;
  return NextResponse.json({ photo: toPhotoDto(stored.photo, { admin: admin.scope }) }, { status: 201 });
}
