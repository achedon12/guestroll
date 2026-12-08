"use client";

import { useState, type FormEvent } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, Dialog, Field, Input, Switch, useNotice } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { formatNumber } from "@/lib/format";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { SouvenirState } from "@/lib/souvenir/page";

/**
 * Publishing the album: its link (password, downloads, how long it works,
 * from the event's gallery-link settings) and the thank-you email. Once the
 * link exists, only the email part is left: for the guests who haven't had it.
 */
export function SouvenirPublish({ eventId, state, photos, onClose, onPublished }: { eventId: string; state: SouvenirState; photos: number; onClose: () => void; onPublished: (state: SouvenirState) => void }) {
  const t = useT();
  const locale = useLocale();
  const notice = useNotice();
  const newLink = state.link === null;
  const [password, setPassword] = useState("");
  const [includePassword, setIncludePassword] = useState(state.defaults.includePassword);
  const [allowDownload, setAllowDownload] = useState(state.defaults.allowDownload);
  const [days, setDays] = useState(String(state.defaults.expiresInDays));
  // Guests who had the old link: after a revoke, they'd keep a dead one.
  const hadOldLink = newLink && state.publishedAt !== null ? state.delivery.contacts - state.delivery.waiting : 0;
  const [resend, setResend] = useState(false);
  const [sendEmails, setSendEmails] = useState(state.delivery.waiting > 0);
  // Some email will go out from this dialog.
  const writing = (sendEmails && state.delivery.waiting > 0) || resend;
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const waiting = state.delivery.waiting;
  const daysNumber = Number(days);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      const res = await api<{ queued: number; souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir/publish`, {
        body: { ...(newLink ? { password, allowDownload, expiresInDays: daysNumber } : {}), includePassword, sendEmails, resendNewLink: resend },
      });
      notice.success(res.queued > 0 ? t(`admin.souvenir.publishedQueued${pluralSuffix(locale, res.queued)}`, { n: formatNumber(res.queued, locale) }) : t("admin.souvenir.published"));
      onPublished(res.souvenir);
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      setError(errorText(t, err instanceof ApiError ? err.code : undefined));
      setBusy(false);
    }
  }

  const first = state.publishedAt === null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={first ? t("admin.souvenir.publishTitle") : newLink ? t("admin.souvenir.newLink") : t("admin.souvenir.emails")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="souvenir-publish" loading={busy} disabled={!first && !newLink && !sendEmails && !resend}>
            {first ? t("admin.souvenir.publish") : newLink ? t("admin.souvenir.newLink") : t("admin.souvenir.send")}
          </Button>
        </>
      }
    >
      <form id="souvenir-publish" onSubmit={submit} className="space-y-4">
        {first && <p>{t(`admin.souvenir.publishBody${pluralSuffix(locale, photos)}`, { n: formatNumber(photos, locale) })}</p>}
        {newLink && (
          <>
            <Field label={t("admin.gallery.password")} hint={t("admin.gallery.passwordHint")} error={errors.password ? t("admin.souvenir.passwordInvalid") : undefined}>
              {(field) => <Input {...field} value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={128} autoComplete="new-password" />}
            </Field>
            <Field label={t("admin.gallery.expiresInDays")} hint={t("admin.form.galleryLinkDaysHint")} error={errors.expiresInDays ? t("errors.invalidField") : undefined}>
              {(field) => <Input {...field} type="number" inputMode="numeric" min={0} max={3650} value={days} onChange={(e) => setDays(e.target.value)} className="max-w-32" />}
            </Field>
            <Switch label={t("admin.gallery.allowDownload")} checked={allowDownload} onChange={setAllowDownload} />
          </>
        )}
        {waiting > 0 ? (
          <Switch label={t(`admin.souvenir.sendEmails${pluralSuffix(locale, waiting)}`, { n: formatNumber(waiting, locale) })} hint={t("admin.souvenir.sendEmailsHint")} checked={sendEmails} onChange={setSendEmails} />
        ) : (
          hadOldLink === 0 && <p className="text-sm text-ink-muted">{state.delivery.contacts > 0 ? t("admin.souvenir.allEmailed") : state.collectGuestEmails ? t("admin.souvenir.noContacts") : t("admin.souvenir.collectOff")}</p>
        )}
        {hadOldLink > 0 && (
          <Switch
            label={t(`admin.souvenir.resendNewLink${pluralSuffix(locale, hadOldLink)}`, { n: formatNumber(hadOldLink, locale) })}
            hint={t("admin.souvenir.resendNewLinkHint")}
            checked={resend}
            onChange={setResend}
          />
        )}
        {writing && <Switch label={t("admin.form.galleryMailIncludesPassword")} hint={t("admin.form.galleryMailIncludesPasswordHint")} checked={includePassword} onChange={setIncludePassword} />}
        {writing && !state.mailConfigured && <p className="text-sm text-ink-muted">{t("admin.souvenir.mailOff")}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
