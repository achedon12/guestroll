"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Card, CardTitle, SegmentedControl } from "@/components/ui";
import { DownloadButton } from "./DownloadButton";

type Scope = "visible" | "favorites" | "all";
const QUERY: Record<Scope, string> = { visible: "", favorites: "?favorites=1", all: "?all=1" };

/** Every photo at full size in one ZIP, after the event: the same archive as the photos tab's Download menu. */
export function ArchiveCard({ eventId, hasFavorites }: { eventId: string; hasFavorites: boolean }) {
  const t = useT();
  const [scope, setScope] = useState<Scope>("visible");
  const scopes: Scope[] = hasFavorites ? ["visible", "favorites", "all"] : ["visible", "all"];
  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <CardTitle as="h3">{t("admin.shareTab.zip.title")}</CardTitle>
        <p className="text-sm text-ink-muted">{t("admin.shareTab.zip.hint")}</p>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{t("admin.album.photos")}</p>
        <SegmentedControl composite fit name={t("admin.album.photos")} value={scope} options={scopes} onChange={setScope} label={(s) => t(`admin.shareTab.zip.scopes.${s}`)} />
        {scope === "all" && <p className="text-xs text-ink-muted">{t("admin.shareTab.zip.allHint")}</p>}
      </div>
      <DownloadButton href={`/api/admin/events/${eventId}/archive${QUERY[scope]}`} preparing={t("admin.downloadState.preparingZip")} messages={{ not_found: t("admin.downloadState.zipEmpty") }}>
        <Download className="size-4" aria-hidden />
        {t("admin.shareTab.zip.download")}
      </DownloadButton>
    </Card>
  );
}
