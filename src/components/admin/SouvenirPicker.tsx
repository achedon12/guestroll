"use client";

import { useCallback, useEffect, useState } from "react";
import { PhotoGrid } from "@/components/guest/PhotoGrid";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, Dialog } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { PhotoDto } from "@/lib/photos";
import { SOUVENIR_SIZE } from "@/lib/souvenir/select";
import type { SouvenirState } from "@/lib/souvenir/page";

type Page = { photos: PhotoDto[]; nextCursor: number | null; nextCursorId: string | null };

/** Picks visible photos that aren't in the album yet, to add them at its end. */
export function SouvenirPicker({ eventId, taken, onClose, onAdded }: { eventId: string; taken: ReadonlySet<string>; onClose: () => void; onAdded: (state: SouvenirState) => void }) {
  const t = useT();
  const locale = useLocale();
  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [cursor, setCursor] = useState<{ before: number; id: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // `loading` starts true for the first page; "Load more" sets it for the next ones.
  const load = useCallback(
    async (after?: { before: number; id: string }) => {
      try {
        const query = new URLSearchParams({ status: "visible" });
        if (after) {
          query.set("before", String(after.before));
          query.set("beforeId", after.id);
        }
        const page = await api<Page>(`/api/admin/events/${eventId}/photos?${query}`);
        setPhotos((list) => [...list, ...page.photos.filter((p) => !taken.has(p.id) && !list.some((q) => q.id === p.id))]);
        setCursor(page.nextCursor !== null && page.nextCursorId ? { before: page.nextCursor, id: page.nextCursorId } : null);
      } catch (err) {
        setError(errorText(t, err instanceof ApiError ? err.code : undefined));
      } finally {
        setLoading(false);
      }
    },
    [eventId, taken, t],
  );

  // Once, when the dialog opens: the next pages come from "Load more".
  const [first] = useState(() => load);
  useEffect(() => {
    void first();
  }, [first]);

  // The album holds SOUVENIR_SIZE.max photos at most, those already in it included.
  const room = Math.max(0, SOUVENIR_SIZE.max - taken.size);

  function toggle(id: string) {
    setSelected((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else if (next.size < room) next.add(id);
      return next;
    });
  }

  async function add() {
    setBusy(true);
    setError(undefined);
    try {
      // In the order they show: newest first, as on the contact sheet.
      const ids = photos.filter((p) => selected.has(p.id)).map((p) => p.id);
      const res = await api<{ souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir/photos`, { body: { ids } });
      onAdded(res.souvenir);
    } catch (err) {
      setError(errorText(t, err instanceof ApiError ? err.code : undefined));
      setBusy(false);
    }
  }

  const n = selected.size;
  const full = room - n <= 0;
  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title={t("admin.souvenir.addTitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={add} loading={busy} disabled={n === 0}>
            {n === 0 ? t("admin.souvenir.addPhotos") : t(`admin.souvenir.addSelected${pluralSuffix(locale, n)}`, { n })}
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <p>{t("admin.souvenir.addHint")}</p>
        {full && <p className="text-sm text-ink-muted">{t("admin.souvenir.addFull", { max: SOUVENIR_SIZE.max })}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!loading && photos.length === 0 && cursor === null ? (
            <p className="text-sm text-ink-muted">{t("admin.souvenir.addNone")}</p>
          ) : (
            <PhotoGrid photos={photos} variant="sheet" selected={selected} onToggle={toggle} className="sm:grid-cols-4 lg:grid-cols-6" />
          )}
          {cursor !== null && (
            <div className="flex justify-center pt-3">
              <Button
                variant="secondary"
                onClick={() => {
                  setLoading(true);
                  void load(cursor);
                }}
                loading={loading}
              >
                {t("common.loadMore")}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
