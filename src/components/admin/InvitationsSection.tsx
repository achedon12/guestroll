"use client";

import { Mail, Send, Trash2 } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { useUnsavedChanges } from "./UnsavedChanges";
import { Button, EventPicker, Field, Input, SegmentedControl, useConfirm } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { InvitationDto } from "@/lib/invitations";
import { CopyField } from "./CopyField";
import { SettingsSection } from "./settings/SettingsSection";
import { useAction } from "./useAction";

const ROLES = ["organizer", "owner"] as const;

/** Invite someone by email: they pick their password from the link, and sign in with that address. */
export function InvitationsSection({ events, locale, initial }: { events: { id: string; name: string }[]; locale: string; initial: InvitationDto[] }) {
  const t = useT();
  const [pending, setPending] = useState<InvitationDto[]>(initial);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof ROLES)[number]>("organizer");
  const [eventIds, setEventIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useUnsavedChanges(email.trim() !== "");
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<{ email: string; url: string; emailed: boolean } | null>(null);
  const confirm = useConfirm();
  const action = useAction();

  const load = useCallback(
    () =>
      api<{ invitations: InvitationDto[] }>("/api/admin/invitations")
        .then((d) => setPending(d.invitations))
        .catch((err: unknown) => setError(errorText(t, err instanceof ApiError ? err.code : undefined))),
    [t],
  );

  async function invite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ url: string; emailed: boolean }>("/api/admin/invitations", { body: { email, role, eventIds } });
      setSent({ email, url: res.url, emailed: res.emailed });
      setEmail("");
      setEventIds([]);
      await load();
    } catch (err) {
      const detail = err instanceof ApiError ? err.details?.email : undefined;
      if (detail === "taken") setError(t("admin.invitations.emailTaken"));
      else setError(detail ? t("admin.invitations.emailInvalid") : errorText(t, err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(invitation: InvitationDto) {
    if (!(await confirm({ title: t("admin.invitations.revoke", { email: invitation.email }), confirmLabel: t("admin.invitations.revokeButton"), tone: "danger" }))) return;
    const res = await action.run(() => api(`/api/admin/invitations/${invitation.id}`, { method: "DELETE" }));
    if (res.ok) await load();
  }

  const date = (ms: number) => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(ms));

  return (
    <SettingsSection id="invitations" title={t("admin.invitations.title")} description={t("admin.invitations.hint")}>
      <form onSubmit={invite} className="space-y-4">
        <Field label={t("admin.loginEmail")} error={error}>
          {(field) => <Input {...field} type="email" inputMode="email" autoComplete="off" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="lea@example.com" required />}
        </Field>
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("admin.accounts.role")}</p>
          <SegmentedControl composite name={t("admin.accounts.role")} value={role} options={ROLES} onChange={setRole} label={(r) => t(`admin.accounts.roles.${r}`)} />
          <p className="text-xs text-ink-muted">{t(`admin.accounts.roleHints.${role}`)}</p>
        </div>
        {role === "organizer" && events.length > 0 && <EventPicker legend={t("admin.accounts.events")} events={events} value={eventIds} onChange={setEventIds} />}
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            <Send className="size-4" aria-hidden />
            {t("admin.invitations.send")}
          </Button>
        </div>
      </form>

      {sent && (
        <div role="status" className="space-y-2 rounded-lg bg-sunken p-3">
          <p className="text-sm font-medium">{sent.emailed ? t("admin.invitations.emailed", { email: sent.email }) : t("admin.invitations.notEmailed", { email: sent.email })}</p>
          <CopyField value={sent.url} />
        </div>
      )}

      {pending.length > 0 && (
        <ul role="list" className="divide-y divide-line rounded-lg text-sm ring-1 ring-line">
          {pending.map((inv) => (
            <li key={inv.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
              <Mail className="size-4 shrink-0 text-ink-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{inv.email}</span>
                <span className="text-ink-muted"> {t(`admin.accounts.roles.${inv.role}`)}, {t("admin.invitations.until", { date: date(inv.expiresAt) })}</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => revoke(inv)} disabled={action.pending} aria-label={t("admin.invitations.revoke", { email: inv.email })}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
