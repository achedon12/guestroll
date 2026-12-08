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
  // What the page shows for a photo while its requests are in flight, so taps quicker than a render
  // don't read a stale prop. Forgotten once the latest answer lands: the photo's own data takes over
  // again, including fresh counts after the album reloads.
  const pending = useRef(new Map<string, HeartState>());
  const queues = useRef(new Map<string, Promise<void>>());
  const latest = useRef(new Map<string, number>());
  const sequence = useRef(0);
  const flip = useRef(false);
  const [said, setSaidText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A live region only speaks when its text changes: "Heart added" twice in a row would be said once.
  // An invisible trailing space every other time makes each message new without changing what is read.
  const say = useCallback((text: string) => {
    flip.current = !flip.current;
    setSaidText(flip.current ? text : `${text} `);
  }, []);

  const react = useCallback(
    (photo: PhotoDto, on?: boolean) => {
      if (photo.reactions === undefined) return;
      const before = pending.current.get(photo.id) ?? { reacted: photo.reacted ?? false, reactions: photo.reactions };
      const want = on ?? !before.reacted;
      if (want === before.reacted) return;
      const shown = { reacted: want, reactions: Math.max(before.reactions + (want ? 1 : -1), 0) };
      pending.current.set(photo.id, shown);
      patch(photo.id, shown);
      setError(null);
      say(t(want ? "guest.reactions.added" : "guest.reactions.removed"));

      const id = ++sequence.current;
      latest.current.set(photo.id, id);
      const send = async () => {
        const res = await fetch(`/api/e/${slug}/photos/${photo.id}/reaction`, { method: want ? "PUT" : "DELETE" }).catch(() => null);
        const body = (await res?.json().catch(() => null)) as { reacted?: boolean; reactions?: number; error?: string } | null;
        if (latest.current.get(photo.id) !== id) return;
        pending.current.delete(photo.id);
        latest.current.delete(photo.id);
        if (res?.ok && typeof body?.reactions === "number") {
          patch(photo.id, { reacted: body.reacted === true, reactions: body.reactions });
        } else {
          patch(photo.id, before);
          setError(errorText(t, body?.error));
        }
      };
      const queued = (queues.current.get(photo.id) ?? Promise.resolve()).then(send);
      queues.current.set(photo.id, queued);
    },
    [slug, patch, t, say],
  );

  return { react, said, error };
}
