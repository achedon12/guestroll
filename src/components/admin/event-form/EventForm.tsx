"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, StatusMessage, cn } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import type { AdminEvent } from "@/lib/events";
import { checkEventForm, eventFieldErrorKey, SHOWN_EVENT_FIELDS } from "@/lib/eventFieldErrors";
import { errorText } from "@/lib/i18n/errors";
import { useUnsavedChanges } from "../UnsavedChanges";
import { AccessSection } from "./AccessSection";
import { AfterSection } from "./AfterSection";
import { ChallengesSection } from "./ChallengesSection";
import { DetailsSection } from "./DetailsSection";
import { GuestbookSection } from "./GuestbookSection";
import { GuestsSection } from "./GuestsSection";
import { LookSection } from "./LookSection";
import { initialState, toRequestBody, type SetField } from "./state";
import { UploadsSection } from "./UploadsSection";

const noSubscribe = () => () => {};

/** Scrolls to the first field marked invalid and focuses it (the form can be 3,000 px tall). */
function focusFirstInvalid(form: HTMLFormElement | null) {
  const target = form?.querySelector<HTMLElement>('[aria-invalid="true"], [data-field-error]');
  if (!target) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  target.focus({ preventScroll: true });
}

/** Creates an event, or edits one when `event` is given. */
/** `usedBytes`: what the event given stores, shown next to its limit. */
/** `nudityCheck`: whether this server can run the nudity check, for a new event (an existing one says it itself). */
export function EventForm({ event, nudityCheck = false, usedBytes }: { event?: AdminEvent; nudityCheck?: boolean; usedBytes?: number }) {
  const t = useT();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState(() => initialState(event));
  // What's saved: the bar shows, and leaving asks, only when the form differs from it.
  const [saved, setSaved] = useState(form);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [focusRequest, setFocusRequest] = useState(0);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  // The form arrives as HTML before its code: what's typed then would show in the
  // field but never reach the state (no unsaved bar, nothing sent). Until the code
  // runs, the fields are disabled and say so.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  const errorCount = Object.keys(errors).length;

  useUnsavedChanges(dirty);

  const set: SetField = (key, value) => {
    setMessage(undefined);
    setForm((f) => ({ ...f, [key]: value }));
    // Edited: that field's message has done its job.
    setErrors((current) => {
      if (!(key in current)) return current;
      const rest = { ...current };
      delete rest[key];
      return rest;
    });
  };

  // "Saved" stays a moment, then the bar steps aside.
  useEffect(() => {
    if (!message?.ok) return;
    const timer = setTimeout(() => setMessage(undefined), 3_000);
    return () => clearTimeout(timer);
  }, [message]);

  // After a refused save, once the errors are on screen.
  useEffect(() => {
    if (focusRequest) focusFirstInvalid(formRef.current);
  }, [focusRequest]);

  const sectionProps = { form, set, errors };

  function refuse(fields: string[]) {
    const shown = fields.filter((field) => SHOWN_EVENT_FIELDS.has(field));
    setErrors(Object.fromEntries(shown.map((field) => [field, t(eventFieldErrorKey(field))])));
    // A field the form has no place for (a switch, the body): no count with nothing to
    // go to, the save bar says it.
    if (shown.length < fields.length) setMessage({ ok: false, text: t("admin.fieldErrors.notShown") });
    if (shown.length) setFocusRequest((n) => n + 1);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(undefined);
    // Checked here first, in the host's language; the server stays the authority.
    const invalid = checkEventForm(form);
    if (invalid.length) return refuse(invalid);
    setBusy(true);
    setErrors({});
    try {
      if (event) {
        await api(`/api/admin/events/${event.id}`, { method: "PATCH", body: toRequestBody(form) });
        const next = { ...form, accessCode: "", removeCode: false };
        setForm(next);
        setSaved(next);
        setMessage({ ok: true, text: t("common.saved") });
        router.refresh();
      } else {
        const { event: created } = await api<{ event: AdminEvent }>("/api/admin/events", { body: toRequestBody(form) });
        setSaved(form);
        router.push(`/admin/events/${created.id}?tab=share`);
      }
    } catch (err) {
      // Field details are the API's English sentences: each field gets its own translated message instead.
      if (err instanceof ApiError && err.details && Object.keys(err.details).length) refuse(Object.keys(err.details));
      else setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  return (
    // noValidate: the browser's bubbles speak the browser's language; these messages speak the host's.
    <form ref={formRef} onSubmit={submit} noValidate aria-busy={!ready || undefined}>
      {/* Keeps its height once ready (invisible), so the form doesn't move. */}
      <p role="status" className={cn("mb-3 text-sm text-ink-muted", ready && "invisible")}>
        {t("common.loading")}
      </p>
      <fieldset disabled={!ready} className="contents">
        <DetailsSection {...sectionProps} />
        <AccessSection {...sectionProps} hasCode={Boolean(event?.hasAccessCode) && !form.removeCode} />
        <UploadsSection {...sectionProps} usedBytes={usedBytes} videoMaxSeconds={event?.videoMaxSeconds} nudityCheck={event?.nudityCheck ?? nudityCheck} />
        <LookSection {...sectionProps} />
        <GuestsSection {...sectionProps} />
        <ChallengesSection {...sectionProps} />
        <GuestbookSection {...sectionProps} />
        <AfterSection {...sectionProps} />
      </fieldset>
      {(!event || dirty || message || errorCount > 0) && (
        <div className="sticky bottom-0 z-10 -mx-(--admin-gutter) flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface px-(--admin-gutter) py-3 md:mx-0 md:mb-4 md:rounded-xl md:border md:px-4 md:shadow-lift">
          {event && dirty && errorCount === 0 && (
            <p className="mr-auto flex items-center gap-2 text-sm font-medium">
              <span className="size-2 rounded-full bg-accent" aria-hidden />
              {t("admin.form.unsaved")}
            </p>
          )}
          {errorCount > 0 && (
            <div role="alert" className="mr-auto">
              <Button variant="ghost" className="text-danger hover:text-danger" onClick={() => focusFirstInvalid(formRef.current)}>
                {errorCount === 1 ? t("admin.unsaved.attentionOne") : t("admin.unsaved.attentionOther", { n: errorCount })}
              </Button>
            </div>
          )}
          <StatusMessage message={message} />
          {event && dirty && (
            <Button
              variant="ghost"
              onClick={() => {
                setForm(saved);
                setErrors({});
                setMessage(undefined);
              }}
            >
              {t("admin.form.discard")}
            </Button>
          )}
          {(!event || dirty) && (
            <Button type="submit" loading={busy} disabled={!ready}>
              {event ? t("common.save") : t("admin.form.create")}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
