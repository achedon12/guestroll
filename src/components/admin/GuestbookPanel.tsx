"use client";

import { Download, Feather } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { MessageCard } from "@/components/guestbook/MessageCard";
import { EmptyPanel } from "./EmptyPanel";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, buttonClass, cn, SegmentedControl, Select, useConfirm, useNotice } from "@/components/ui";
import { api } from "@/lib/client/api";
import { BulkError, runBulk } from "@/lib/client/bulk";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { MessageDto } from "@/lib/messages";
import { NO_MOMENT } from "@/lib/moments";
import { ListError } from "./moderation/ListError";
import { SelectionBar, type BulkAction } from "./moderation/SelectionBar";
import { useCursorList, type Cursor } from "./moderation/useCursorList";
import { useSelection } from "./moderation/useSelection";

const FILTERS = ["all", "pending", "visible", "hidden"] as const;
type Filter = (typeof FILTERS)[number];
type Page = { messages: MessageDto[]; nextCursor: number | null; nextCursorId?: string | null };

/** The guests' messages: read, listen, approve, hide or delete, and download the whole book. */
/** `moments`: the programme, earliest first; a moment filter once there is one (messages by when they were written). */
export function GuestbookPanel({ eventId, locale, moments = [] }: { eventId: string; locale: string; moments?: { id: string; label: string }[] }) {
  const t = useT();
  const uiLocale = useLocale();
  const [filter, setFilter] = useState<Filter>("all");
  const [momentId, setMomentId] = useState("");
  const [busy, setBusy] = useState(false);
  const notice = useNotice();
  const confirm = useConfirm();

  const load = useCallback(
    async (cursor: Cursor | null, signal: AbortSignal) => {
      const query = new URLSearchParams();
      if (filter !== "all") query.set("status", filter);
      if (momentId) query.set("moment", momentId);
      if (cursor) {
        query.set("before", String(cursor.before));
        if (cursor.beforeId) query.set("beforeId", cursor.beforeId);
      }
      const page = await api<Page>(`/api/admin/events/${eventId}/messages?${query}`, { signal });
      return { items: page.messages, next: page.nextCursor === null ? null : { before: page.nextCursor, beforeId: page.nextCursorId ?? null } };
    },
    [eventId, filter, momentId],
  );
  const list = useCursorList(load, `${eventId}:${filter}:${momentId}`);
  const messages = list.items;
  const order = useMemo(() => messages.map((m) => m.id), [messages]);
  const selection = useSelection(order);

  async function act(action: BulkAction) {
    if (action !== "approve" && action !== "hide" && action !== "delete") return;
    const ids = [...selection.selected];
    if (
      action === "delete" &&
      !(await confirm({
        title: t("guestbook.deleteConfirm", { n: ids.length }),
        body: t("admin.confirm.irreversible"),
        confirmLabel: t(`admin.moderation.deleteMessages${pluralSuffix(uiLocale, ids.length)}`, { n: ids.length }),
        tone: "danger",
      }))
    )
      return;
    setBusy(true);
    let done = ids;
    try {
      const n = await runBulk(`/api/admin/events/${eventId}/messages`, action, ids);
      notice.success(t(`admin.moderation.messagesDone.${action}${pluralSuffix(uiLocale, n)}`, { n }));
    } catch (error) {
      const stopped = error instanceof BulkError ? error.done : 0;
      // Only the chunks the server accepted; `stopped` counts rows, not ids.
      done = error instanceof BulkError ? [...error.sent] : [];
      notice.error(t("admin.moderation.partial", { done: stopped, total: ids.length, error: errorText(t, error instanceof BulkError ? error.code : undefined) }));
    }
    const changed = new Set(done);
    const status: MessageDto["status"] = action === "approve" ? "visible" : "hidden";
    list.mutate((items) =>
      action === "delete"
        ? items.filter((m) => !changed.has(m.id))
        : items.map((m) => (changed.has(m.id) ? { ...m, status } : m)).filter((m) => !changed.has(m.id) || filter === "all" || m.status === filter),
    );
    selection.clear();
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            composite
            role="tabs"
            name={t("guestbook.title")}
            value={filter}
            options={FILTERS}
            label={(f) => t(`admin.moderation.${f}`)}
            onChange={(f) => {
              selection.clear();
              setFilter(f);
            }}
          />
          {moments.length > 0 && (
            <Select
              aria-label={t("admin.moments.filter")}
              value={momentId}
              onChange={(e) => {
                selection.clear();
                setMomentId(e.target.value);
              }}
              className="h-11 w-auto max-w-56 py-1 text-sm sm:h-9"
            >
              <option value="">{t("admin.moments.allMoments")}</option>
              {[...moments, { id: NO_MOMENT, label: t("admin.moments.none") }].map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </Select>
          )}
        </div>
        <a href={`/api/admin/events/${eventId}/messages/archive`} className={buttonClass("secondary", "sm")}>
          <Download className="size-4" aria-hidden />
          {t("guestbook.download")}
        </a>
      </div>

      {list.status === "error" && <ListError message={t("admin.moderation.messagesLoadFailed")} code={list.error} onRetry={list.reload} />}
      {list.status === "ready" && messages.length === 0 && <EmptyPanel icon={Feather}>{t("guestbook.empty")}</EmptyPanel>}
      {messages.length > 0 && (
        <ul role="list" className="grid items-start gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {messages.map((m) => (
            <li key={m.id}>
              <MessageCard
                message={m}
                locale={locale}
                className={cn(selection.selected.has(m.id) && "ring-2 ring-accent")}
                actions={
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-ink-muted">
                    <input type="checkbox" className="size-4 accent-[var(--color-ink)]" checked={selection.selected.has(m.id)} onChange={() => selection.toggle(m.id)} />
                    {m.status === "pending" ? t("guest.pendingReview") : t("admin.moderation.select")}
                  </label>
                }
              />
            </li>
          ))}
        </ul>
      )}

      {list.status === "ready" && list.error && <ListError message={t("admin.moderation.messagesLoadFailed")} code={list.error} onRetry={list.loadMore} />}
      {list.hasMore && !list.error && (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={list.loadMore} loading={list.loadingMore}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}

      <SelectionBar count={selection.count} busy={busy} onAction={act} onClear={selection.clear} actions={["approve", "hide", "delete"]} />
    </div>
  );
}
