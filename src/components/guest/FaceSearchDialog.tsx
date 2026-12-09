"use client";

import { Camera } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, Dialog } from "@/components/ui";
import { CONSENT_FIELD, CONSENT_VALUE, SELFIE_FIELD } from "@/lib/faces/consent";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { PhotoDto } from "@/lib/photos";

/** The selfie is shrunk in the browser first: 1024 px is plenty for one face, and a phone's 12 MP photo isn't sent for it. */
const SELFIE_SIDE = 1024;

async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, SELFIE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    // Cleared: the pixels don't stay in the page's memory longer than needed.
    canvas.width = 0;
    canvas.height = 0;
    return blob ?? file;
  } catch {
    // A format the browser can't draw: the server reads it, or says it can't.
    return file;
  }
}

interface Props {
  slug: string;
  keepDays: number;
  onClose: () => void;
  /** The photos found: the page shows them where the album is. */
  onFound: (photos: PhotoDto[]) => void;
}

/**
 * Consent first, in words, with a box the guest ticks themselves; then the
 * selfie, from the front camera where the phone offers it. Saying no (closing,
 * "Not now") sends nothing and changes nothing else on the page.
 */
export default function FaceSearchDialog({ slug, keepDays, onClose, onFound }: Props) {
  const t = useT();
  const locale = useLocale();
  const consentId = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [none, setNone] = useState(false);

  function takeSelfie() {
    setError(undefined);
    if (!consent) {
      setError(t("faces.consentNeeded"));
      box.current?.focus();
      return;
    }
    input.current?.click();
  }

  async function search(file: File) {
    setBusy(true);
    setNone(false);
    setError(undefined);
    try {
      const form = new FormData();
      form.set(CONSENT_FIELD, CONSENT_VALUE);
      form.set(SELFIE_FIELD, await shrink(file), "selfie.jpg");
      const res = await fetch(`/api/e/${slug}/faces`, { method: "POST", body: form }).catch(() => null);
      if (!res) return setError(errorText(t, "offline"));
      const data = (await res.json().catch(() => ({}))) as { photos?: PhotoDto[]; error?: string };
      if (!res.ok || !data.photos) return setError(errorText(t, data.error));
      if (data.photos.length === 0) return setNone(true);
      onFound(data.photos);
    } finally {
      setBusy(false);
    }
  }

  const keep = keepDays > 0 ? t(`faces.keep${pluralSuffix(locale, keepDays)}`, { n: keepDays }) : t("faces.keepNone");

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("faces.dialogTitle")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {none ? t("faces.close") : t("faces.notNow")}
          </Button>
          <Button onClick={takeSelfie} loading={busy}>
            <Camera className="size-4" aria-hidden />
            {none ? t("faces.again") : t("faces.takeSelfie")}
          </Button>
        </>
      }
    >
      <p>{t("faces.what")}</p>
      <p>{keep}</p>
      <p>{t("faces.withdraw")}</p>
      {/* Never ticked in advance: the guest's own act is the consent. */}
      <label htmlFor={consentId} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg bg-canvas p-3 font-medium text-ink ring-1 ring-line">
        <input
          ref={box}
          id={consentId}
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-[var(--color-ink)]"
          checked={consent}
          onChange={(e) => {
            setConsent(e.target.checked);
            setError(undefined);
          }}
        />
        <span>{t("faces.consent")}</span>
      </label>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="user"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Emptied at once: the file input doesn't keep the selfie either.
          e.target.value = "";
          if (file && consent) void search(file);
        }}
      />
      <p role="status" className="text-sm font-medium text-ink">
        {busy ? t("faces.searching") : none ? t("faces.none") : ""}
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
