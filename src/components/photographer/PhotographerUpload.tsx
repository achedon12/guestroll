"use client";

import { CheckCircle2, ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "@/components/ui";
import { sendFiles, type SendProgress } from "@/lib/client/sendFiles";
import { errorText } from "@/lib/i18n/errors";

/** The photographer's page: pick files, they go one after the other at full quality. */
export function PhotographerUpload({ token, held }: { token: string; held: boolean }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<SendProgress | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [sent, setSent] = useState(0);

  async function upload(files: File[]) {
    setErrors([]);
    const result = await sendFiles(files, `/api/u/${token}/photos`, {}, {
      progress: setProgress,
      error: (file, code) => setErrors((list) => [...list, `${file.name}: ${errorText(t, code)}`].slice(-20)),
    });
    setSent((n) => n + result.done - result.failed);
  }

  const running = progress !== null && progress.done < progress.total;
  return (
    <div className="space-y-4">
      <input
        ref={input}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void upload(files);
        }}
      />
      <Button size="lg" onClick={() => input.current?.click()} loading={running}>
        <ImagePlus className="size-5" aria-hidden />
        {t("photographer.choose")}
      </Button>
      {progress && (
        <div className="space-y-1.5" role="status">
          <div className="h-1.5 rounded-sm bg-sunken">
            <div className="h-full rounded-sm bg-ink transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
          <p className="text-sm tabular-nums text-ink-muted">
            {t("photographer.progress", { done: progress.done - progress.failed, total: progress.total })}
            {progress.failed > 0 && <span className="text-danger"> {t("admin.import.failed", { n: progress.failed })}</span>}
          </p>
        </div>
      )}
      {!running && sent > 0 && (
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="size-4 shrink-0 text-ok" aria-hidden />
          {t(held ? "photographer.sentHeld" : "photographer.sent", { n: sent })}
        </p>
      )}
      {errors.length > 0 && (
        <ul className="space-y-1 text-sm text-danger" role="alert">
          {errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
