"use client";

import { useCallback, useRef, useState } from "react";
import { errorText } from "@/lib/i18n/errors";
import type { Translate } from "@/lib/i18n/translate";
import type { PhotoDto } from "@/lib/photos";

type HeartState = { reacted: boolean; reactions: number };

/**
 * The guest's hearts: shown at once, then sent. Requests for one photo go one
 * after the other, so quick taps reach the server in the order they were made,
 * and only the answer to the latest one is shown (the count may have moved with
 * other guests' hearts meanwhile). A refusal puts the heart back as it was.
 */
export function useHearts(slug: string, patch: (id: string, change: HeartState) => void, t: Translate) {
  // What the page shows for each photo touched: taps quicker than a render read it, not a stale prop.
  const known = useRef(new Map<string, HeartState>());
  const queues = useRef(new Map<string, Promise<void>>());
  const latest = useRef(new Map<string, number>());
  const sequence = useRef(0);
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | null>(null);

  const react = useCallback(
    (photo: PhotoDto, on?: boolean) => {
      if (photo.reactions === undefined) return;
      const before = known.current.get(photo.id) ?? { reacted: photo.reacted ?? false, reactions: photo.reactions };
      const want = on ?? !before.reacted;
      if (want === before.reacted) return;
      const shown = { reacted: want, reactions: Math.max(before.reactions + (want ? 1 : -1), 0) };
      known.current.set(photo.id, shown);
      patch(photo.id, shown);
      setError(null);
      setSaid(t(want ? "guest.reactions.added" : "guest.reactions.removed"));

      const id = ++sequence.current;
      latest.current.set(photo.id, id);
      const send = async () => {
        const res = await fetch(`/api/e/${slug}/photos/${photo.id}/reaction`, { method: want ? "PUT" : "DELETE" }).catch(() => null);
        const body = (await res?.json().catch(() => null)) as { reacted?: boolean; reactions?: number; error?: string } | null;
        if (latest.current.get(photo.id) !== id) return;
        if (res?.ok && typeof body?.reactions === "number") {
          const confirmed = { reacted: body.reacted === true, reactions: body.reactions };
          known.current.set(photo.id, confirmed);
          patch(photo.id, confirmed);
        } else {
          known.current.set(photo.id, before);
          patch(photo.id, before);
          setError(errorText(t, body?.error));
        }
      };
      const queued = (queues.current.get(photo.id) ?? Promise.resolve()).then(send);
      queues.current.set(photo.id, queued);
    },
    [slug, patch, t],
  );

  return { react, said, error };
}
