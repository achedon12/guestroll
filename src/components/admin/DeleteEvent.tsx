"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/I18nProvider";
import { Button, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import { useAction } from "./useAction";

/** Typing the name is the confirmation: deleting removes every photo from disk. */
export function DeleteEvent({ eventId, name }: { eventId: string; name: string }) {
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const { run, pending } = useAction();

  async function remove() {
    const ok = await confirm({
      title: t("admin.form.deleteTitle", { name }),
      body: t("admin.form.deleteBody"),
      confirmLabel: t("admin.form.deleteEvent"),
      tone: "danger",
      requireText: name,
      requireLabel: t("admin.form.deleteConfirm"),
    });
    if (!ok) return;
    // Leave the page only once the server confirms: a failed delete stays here, with its error.
    const result = await run(() => api(`/api/admin/events/${eventId}`, { method: "DELETE" }));
    if (!result.ok) return;
    router.replace("/admin/events");
    router.refresh();
  }

  // `!`: the base class sets nowrap and a fixed height, and cn() doesn't merge them away (a
  // long label in French or German otherwise widened the page at 320 px).
  return (
    <Button variant="danger" loading={pending} onClick={remove} className="h-auto! min-h-10 max-w-full py-2 whitespace-normal!">
      <Trash2 className="size-4" aria-hidden />
      {t("admin.form.deleteEvent")}
    </Button>
  );
}
