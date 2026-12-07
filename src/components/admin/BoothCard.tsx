"use client";

import { Camera, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, buttonClass, Card, CardTitle, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import { CopyField } from "./CopyField";
import { useAction } from "./useAction";

/** Turns the photo booth on, shows its link, replaces or revokes it. */
export function BoothCard({ eventId, url, initialKey }: { eventId: string; url: string; initialKey: string | null }) {
  const t = useT();
  const [key, setKey] = useState(initialKey);
  const confirm = useConfirm();
  const { run, pending } = useAction();

  async function renew() {
    if (key && !(await confirm({ title: t("admin.booth.newLinkTitle"), body: t("admin.booth.newLinkBody"), confirmLabel: t("admin.booth.newLink"), tone: "danger" }))) return;
    const res = await run(() => api<{ boothKey: string }>(`/api/admin/events/${eventId}/booth`, { method: "POST" }));
    if (res.ok) setKey(res.value.boothKey);
  }

  async function disable() {
    const res = await run(() => api(`/api/admin/events/${eventId}/booth`, { method: "DELETE" }));
    if (res.ok) setKey(null);
  }

  const boothUrl = key ? `${url}/booth?key=${key}` : null;

  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <CardTitle as="h3">{t("admin.booth.title")}</CardTitle>
        <p className="text-sm text-ink-muted">{t("admin.booth.hint")}</p>
      </div>
      {boothUrl ? (
        <>
          <CopyField value={boothUrl} />
          <div className="flex flex-wrap gap-2">
            <a href={boothUrl} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}>
              <ExternalLink className="size-4" aria-hidden />
              {t("admin.booth.open")}
            </a>
            <Button size="sm" variant="ghost" onClick={renew} loading={pending}>
              <RefreshCw className="size-4" aria-hidden />
              {t("admin.booth.newLink")}
            </Button>
            <Button size="sm" variant="ghost" onClick={disable} disabled={pending}>
              {t("admin.booth.disable")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button variant="secondary" onClick={renew} loading={pending}>
            <Camera className="size-4" aria-hidden />
            {t("admin.booth.enable")}
          </Button>
        </div>
      )}
    </Card>
  );
}
