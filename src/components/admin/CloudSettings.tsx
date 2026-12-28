"use client";

import { Plug, Unplug } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, SegmentedControl, StatusMessage, Switch, PasswordInput } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import { SettingsSection } from "./settings/SettingsSection";
import { useUnsavedChanges } from "./UnsavedChanges";

interface Form {
  url: string;
  user: string;
  password: string;
  folder: string;
  autoExport: boolean;
}

const EMPTY: Form = { url: "", user: "", password: "", folder: "Guestroll", autoExport: false };

/** The saved settings, as the server sends them (never the password itself). */
export type SavedCloud = (Omit<Form, "password"> & { hasPassword: boolean }) | null;

const toForm = (cloud: SavedCloud): Form => (cloud ? { url: cloud.url, user: cloud.user, password: "", folder: cloud.folder, autoExport: cloud.autoExport } : EMPTY);

export type Destination = "webdav" | "google";

/** Google Drive's state, as the server sends it (never the token). */
export interface SavedGoogle {
  available: boolean;
  connected: boolean;
  email: string | null;
  folder: string;
  autoExport: boolean;
}

/**
 * Where albums are sent: a WebDAV server or a Google Drive, one at a time.
 * Saving one picks it. Everything comes from the page, `googleResult` included
 * (`?google=` on the way back from Google's consent page).
 */
export function CloudSettings({ initial, google, destination, googleResult }: { initial: SavedCloud; google: SavedGoogle | null; destination: Destination | null; googleResult?: string }) {
  const t = useT();
  const [active, setActive] = useState<Destination | null>(destination);
  const [tab, setTab] = useState<Destination>(googleResult ? "google" : (destination ?? "webdav"));
  const name = (d: Destination) => t(`admin.cloud.destinations.${d}`);
  return (
    <SettingsSection id="cloud" title={t("admin.cloud.title")} description={t("admin.cloud.hint")}>
      <div className="space-y-4">
        {google && (
          <div className="space-y-2">
            <SegmentedControl composite fit name={t("admin.cloud.destination")} value={tab} options={["webdav", "google"] as const} onChange={setTab} label={name} />
            {active && <p className="text-sm text-ink-muted">{active === tab ? t("admin.cloud.inUse") : t("admin.cloud.otherInUse", { name: name(active) })}</p>}
          </div>
        )}
        {tab === "google" && google ? <GoogleDriveForm initial={google} result={googleResult} onChange={setActive} /> : <WebdavForm initial={initial} onChange={setActive} />}
      </div>
    </SettingsSection>
  );
}

/** The WebDAV server albums are sent to (Nextcloud and the like). */
function WebdavForm({ initial, onChange }: { initial: SavedCloud; onChange: (destination: Destination | null) => void }) {
  const t = useT();
  const [form, setForm] = useState<Form>(() => toForm(initial));
  const [saved, setSaved] = useState<{ hasPassword: boolean } | null>(initial ? { hasPassword: initial.hasPassword } : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState<"save" | "test" | "clear" | null>(null);
  const [baseline, setBaseline] = useState(() => JSON.stringify(toForm(initial)));
  useUnsavedChanges(JSON.stringify(form) !== baseline);

  const apply = (cloud: SavedCloud) => {
    setSaved(cloud ? { hasPassword: cloud.hasPassword } : null);
    setForm(toForm(cloud));
    setBaseline(JSON.stringify(toForm(cloud)));
  };

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const fieldError = (key: string) =>
    errors[key] ? t(key === "password" ? "admin.mail.passwordAgain" : key === "url" ? "admin.cloud.urlInvalid" : "errors.invalidField") : undefined;

  async function run(kind: "save" | "test", e?: FormEvent) {
    e?.preventDefault();
    setBusy(kind);
    setErrors({});
    setMessage(undefined);
    try {
      if (kind === "save") {
        // The response is the saved state: no second request.
        const res = await api<{ cloud: SavedCloud; destination: Destination | null }>("/api/admin/cloud", { method: "PUT", body: form });
        apply(res.cloud);
        onChange(res.destination);
        setMessage({ ok: true, text: t("common.saved") });
      } else {
        const res = await api<{ ok: boolean; message?: string }>("/api/admin/cloud/test", { body: form });
        setMessage(res.ok ? { ok: true, text: t("admin.cloud.testOk") } : { ok: false, text: t("admin.cloud.testFailed", { message: res.message ?? "" }) });
      }
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(null);
    }
  }

  async function clear() {
    setBusy("clear");
    setMessage(undefined);
    try {
      const res = await api<{ destination: Destination | null }>("/api/admin/cloud", { method: "DELETE" });
      apply(null);
      onChange(res.destination);
    } catch (err) {
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    }
    setBusy(null);
  }

  return (
    <form onSubmit={(e) => run("save", e)} className="space-y-4">
      <Field label={t("admin.cloud.url")} hint={t("admin.cloud.urlHint")} error={fieldError("url")}>
        {(field) => (
          <Input {...field} value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://cloud.example.com/remote.php/dav/files/lea/" autoComplete="off" />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("admin.mail.user")} error={fieldError("user")}>
          {(field) => <Input {...field} value={form.user} onChange={(e) => set("user", e.target.value)} autoComplete="off" />}
        </Field>
        <Field label={t("admin.cloud.password")} hint={saved?.hasPassword ? t("admin.mail.passwordKept") : t("admin.cloud.passwordHint")} error={fieldError("password")}>
          {(field) => (
            <PasswordInput {...field} value={form.password} onChange={(e) => set("password", e.target.value)} placeholder={saved?.hasPassword ? "••••••••" : ""} autoComplete="new-password" />
          )}
        </Field>
      </div>
      <Field label={t("admin.cloud.folder")} hint={t("admin.cloud.folderHint")} error={fieldError("folder")}>
        {(field) => <Input {...field} value={form.folder} onChange={(e) => set("folder", e.target.value)} />}
      </Field>
      <Switch label={t("admin.cloud.autoExport")} checked={form.autoExport} onChange={(v) => set("autoExport", v)} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <StatusMessage message={message} />
        {saved && (
          <Button variant="ghost" onClick={clear} loading={busy === "clear"}>
            <Unplug className="size-4" aria-hidden />
            {t("admin.cloud.disconnect")}
          </Button>
        )}
        <Button variant="secondary" onClick={() => run("test")} loading={busy === "test"} disabled={!form.url || !form.user}>
          <Plug className="size-4" aria-hidden />
          {t("admin.cloud.test")}
        </Button>
        <Button type="submit" loading={busy === "save"}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

const GOOGLE_RESULTS = ["connected", "denied", "expired", "failed", "unavailable"] as const;

/**
 * The Google Drive albums are sent to: connected through Google's consent page
 * (the server holds the token, never shown), then a folder and the switch.
 */
function GoogleDriveForm({ initial, result, onChange }: { initial: SavedGoogle; result?: string; onChange: (destination: Destination | null) => void }) {
  const t = useT();
  const [google, setGoogle] = useState(initial);
  const [form, setForm] = useState({ folder: initial.folder, autoExport: initial.autoExport });
  const [baseline, setBaseline] = useState(() => JSON.stringify({ folder: initial.folder, autoExport: initial.autoExport }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const known = GOOGLE_RESULTS.find((r) => r === result);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | undefined>(known ? { ok: known === "connected", text: t(`admin.cloud.google.results.${known}`) } : undefined);
  const [busy, setBusy] = useState<"connect" | "save" | "test" | "disconnect" | null>(null);
  useUnsavedChanges(google.connected && JSON.stringify(form) !== baseline);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.details) setErrors(err.details);
    setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
  };

  async function connect() {
    setBusy("connect");
    setMessage(undefined);
    try {
      const { url } = await api<{ url: string }>("/api/admin/cloud/google/connect", { method: "POST" });
      window.location.assign(url);
    } catch (err) {
      fail(err);
      setBusy(null);
    }
  }

  async function run(kind: "save" | "test", e?: FormEvent) {
    e?.preventDefault();
    setBusy(kind);
    setErrors({});
    setMessage(undefined);
    try {
      if (kind === "save") {
        const res = await api<{ google: SavedGoogle; destination: Destination | null }>("/api/admin/cloud/google", { method: "PUT", body: form });
        setGoogle(res.google);
        setBaseline(JSON.stringify({ folder: res.google.folder, autoExport: res.google.autoExport }));
        onChange(res.destination);
        setMessage({ ok: true, text: t("common.saved") });
      } else {
        const res = await api<{ ok: boolean; message?: string }>("/api/admin/cloud/google/test", { body: form });
        setMessage(res.ok ? { ok: true, text: t("admin.cloud.google.testOk") } : { ok: false, text: t("admin.cloud.testFailed", { message: res.message ?? "" }) });
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy("disconnect");
    setMessage(undefined);
    try {
      const res = await api<{ google: SavedGoogle; destination: Destination | null }>("/api/admin/cloud/google", { method: "DELETE" });
      setGoogle(res.google);
      onChange(res.destination);
    } catch (err) {
      fail(err);
    }
    setBusy(null);
  }

  if (!google.available) return <p className="text-sm text-ink-muted">{t("admin.cloud.google.unavailable")}</p>;

  if (!google.connected) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">{t("admin.cloud.google.hint")}</p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <StatusMessage message={message} />
          <Button onClick={connect} loading={busy === "connect"}>
            <Plug className="size-4" aria-hidden />
            {t("admin.cloud.google.connect")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => run("save", e)} className="space-y-4">
      <p className="text-sm text-ink-muted">{google.email ? t("admin.cloud.google.connectedAs", { email: google.email }) : t("admin.cloud.google.connected")}</p>
      <Field label={t("admin.cloud.folder")} hint={t("admin.cloud.google.folderHint")} error={errors.folder ? t("errors.invalidField") : undefined}>
        {(field) => <Input {...field} value={form.folder} onChange={(e) => setForm((f) => ({ ...f, folder: e.target.value }))} />}
      </Field>
      <Switch label={t("admin.cloud.autoExport")} checked={form.autoExport} onChange={(v) => setForm((f) => ({ ...f, autoExport: v }))} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <StatusMessage message={message} />
        <Button variant="ghost" onClick={disconnect} loading={busy === "disconnect"}>
          <Unplug className="size-4" aria-hidden />
          {t("admin.cloud.disconnect")}
        </Button>
        <Button variant="secondary" onClick={() => run("test")} loading={busy === "test"}>
          <Plug className="size-4" aria-hidden />
          {t("admin.cloud.test")}
        </Button>
        <Button type="submit" loading={busy === "save"}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}
