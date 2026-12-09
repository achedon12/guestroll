"use client";

import { ImagePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import type { AdminEvent } from "@/lib/events";
import type { ImageKind, PageImage } from "@/lib/guestPage/style";
import { errorText } from "@/lib/i18n/errors";

/**
 * Upload, replace or remove one of the custom page's pictures. Saved at once,
 * like the logo: the server encodes it, then answers with the event.
 */
export function PageImageField({ eventId, slug, kind, image, onChange, onError }: { eventId: string; slug: string; kind: ImageKind; image: PageImage | null; onChange: (event: AdminEvent) => void; onError: (message: string) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const label = t(kind === "card" ? "admin.guestPage.cardUpload" : "admin.guestPage.imageUpload");

  async function upload(file: File) {
    setBusy(true);
    const body = new FormData();
    body.append("image", file);
    const res = await fetch(`/api/admin/events/${eventId}/page-image/${kind}`, { method: "POST", body }).catch(() => null);
    const data = res ? ((await res.json().catch(() => ({}))) as { event?: AdminEvent; error?: string }) : { error: "offline" };
    if (data.event) onChange(data.event);
    else onError(errorText(t, data.error));
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    try {
      onChange((await api<{ event: AdminEvent }>(`/api/admin/events/${eventId}/page-image/${kind}`, { method: "DELETE" })).event);
    } catch (err) {
      onError(errorText(t, err instanceof ApiError ? err.code : undefined));
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/heic,image/avif"
        className="hidden"
        aria-label={label}
        data-testid={`page-${kind}-input`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void upload(file);
        }}
      />
      {image && (
        // eslint-disable-next-line @next/next/no-img-element -- the smallest encoded copy, from the access-checked route
        <img src={`/api/e/${slug}/page-image/${kind}.${image.widths[0]}.webp?v=${image.version}`} alt="" className="h-11 w-16 rounded-md bg-canvas object-cover ring-1 ring-line" />
      )}
      <Button variant="secondary" onClick={() => input.current?.click()} loading={busy}>
        <ImagePlus className="size-4" aria-hidden />
        {image ? t("admin.guestPage.replace") : label}
      </Button>
      {image && (
        <Button variant="ghost" onClick={remove} disabled={busy}>
          <Trash2 className="size-4" aria-hidden />
          {t("admin.guestPage.remove")}
        </Button>
      )}
    </div>
  );
}
