"use client";

import { Plug, Unplug } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, PasswordInput, StatusMessage } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { LibraryDestination, LibrarySettingsDto } from "@/lib/library/types";
import { SettingsSection } from "./settings/SettingsSection";
import { useUnsavedChanges } from "./UnsavedChanges";

// Kept in step with lib/library/immich.ts (a client file can't import it).
const IMMICH_PERMISSIONS = "asset.upload, album.create, album.read, albumAsset.create, user.read";

type ImmichDraft = { url: string; apiKey: string };
type WebdavDraft = { url: string; user: string; password: string; folder: string };

const immichDraft = (s: LibrarySettingsDto): ImmichDraft => ({ url: s.immich?.url ?? "", apiKey: "" });
const webdavDraft = (s: LibrarySettingsDto): WebdavDraft => ({ url: s.webdav?.url ?? "", user: s.webdav?.user ?? "", password: "", folder: s.webdav?.folder ?? "Guestroll" });

/** The photo libraries events can sync to (Immich, a Nextcloud): owners only. `initial` comes from the page. */
export function LibrarySettings({ initial }: { initial: LibrarySettingsDto }) {
  const t = useT();
  const [saved, setSaved] = useState(initial);
  return (
    <SettingsSection id="library" title={t("admin.library.title")} description={t("admin.library.hint")}>
      <ImmichForm saved={saved} onSaved={setSaved} />
      <WebdavForm saved={saved} onSaved={setSaved} />
    </SettingsSection>
  );
}

/** Save, test and disconnect, shared by both forms. */
function useDestination<D>(destination: LibraryDestination, saved: LibrarySettingsDto, onSaved: (s: LibrarySettingsDto) => void, toDraft: (s: LibrarySettingsDto) => D) {
  const t = useT();
  const [draft, setDraft] = useState<D>(() => toDraft(saved));
  const [baseline, setBaseline] = useState(() => JSON.stringify(toDraft(saved)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState<"save" | "test" | "clear" | null>(null);
  useUnsavedChanges(JSON.stringify(draft) !== baseline);

  const apply = (library: LibrarySettingsDto) => {
    onSaved(library);
    setDraft(toDraft(library));
    setBaseline(JSON.stringify(toDraft(library)));
  };

  async function run(kind: "save" | "test" | "clear", e?: FormEvent) {
    e?.preventDefault();
    setBusy(kind);
    setErrors({});
    setMessage(undefined);
    try {
      if (kind === "save") {
        apply((await api<{ library: LibrarySettingsDto }>(`/api/admin/library/${destination}`, { method: "PUT", body: draft })).library);
        setMessage({ ok: true, text: t("common.saved") });
      } else if (kind === "clear") {
        apply((await api<{ library: LibrarySettingsDto }>(`/api/admin/library/${destination}`, { method: "DELETE" })).library);
      } else {
        const res = await api<{ ok: boolean; message?: string; version?: string; user?: string }>(`/api/admin/library/${destination}/test`, { body: draft });
        setMessage(
          !res.ok
            ? { ok: false, text: t("admin.library.testFailed", { message: res.message ?? "" }) }
            : { ok: true, text: res.version ? t("admin.library.testOkImmich", { version: res.version, user: res.user || "?" }) : t("admin.library.testOk") },
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(null);
    }
  }

  const fieldError = (key: string) => (errors[key] ? t(errors[key] === "required" ? "admin.library.secretRequired" : key === "url" ? "admin.library.urlInvalid" : "errors.invalidField") : undefined);
  return { draft, set: <K extends keyof D>(key: K, value: D[K]) => setDraft((d) => ({ ...d, [key]: value })), run, busy, message, fieldError };
}

function Actions({ connected, canTest, busy, message, run }: { connected: boolean; canTest: boolean; busy: string | null; message?: { ok: boolean; text: string }; run: (kind: "test" | "clear") => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <StatusMessage message={message} />
      {connected && (
        <Button variant="ghost" onClick={() => run("clear")} loading={busy === "clear"}>
          <Unplug className="size-4" aria-hidden />
          {t("admin.library.disconnect")}
        </Button>
      )}
      <Button variant="secondary" onClick={() => run("test")} loading={busy === "test"} disabled={!canTest}>
        <Plug className="size-4" aria-hidden />
        {t("admin.library.test")}
      </Button>
      <Button type="submit" loading={busy === "save"}>
        {t("common.save")}
      </Button>
    </div>
  );
}

function ImmichForm({ saved, onSaved }: { saved: LibrarySettingsDto; onSaved: (s: LibrarySettingsDto) => void }) {
  const t = useT();
  const { draft, set, run, busy, message, fieldError } = useDestination("immich", saved, onSaved, immichDraft);
  const hasKey = Boolean(saved.immich?.hasApiKey);
  return (
    <form onSubmit={(e) => run("save", e)} className="space-y-4" aria-labelledby="library-immich">
      <h3 id="library-immich" className="text-base font-semibold">
        {t("admin.library.immichTitle")}
      </h3>
      <Field label={t("admin.library.immichUrl")} hint={t("admin.library.immichUrlHint")} error={fieldError("url")}>
        {(field) => <Input {...field} value={draft.url} onChange={(e) => set("url", e.target.value)} placeholder="http://192.168.1.20:2283" autoComplete="off" inputMode="url" />}
      </Field>
      <Field label={t("admin.library.apiKey")} hint={hasKey ? t("admin.library.secretKept") : t("admin.library.apiKeyHint", { permissions: IMMICH_PERMISSIONS })} error={fieldError("apiKey")}>
        {(field) => <PasswordInput {...field} value={draft.apiKey} onChange={(e) => set("apiKey", e.target.value)} placeholder={hasKey ? "••••••••" : ""} autoComplete="off" />}
      </Field>
      <Actions connected={saved.immich !== null} canTest={Boolean(draft.url)} busy={busy} message={message} run={(kind) => void run(kind)} />
    </form>
  );
}

function WebdavForm({ saved, onSaved }: { saved: LibrarySettingsDto; onSaved: (s: LibrarySettingsDto) => void }) {
  const t = useT();
  const { draft, set, run, busy, message, fieldError } = useDestination("webdav", saved, onSaved, webdavDraft);
  const hasPassword = Boolean(saved.webdav?.hasPassword);
  return (
    <form onSubmit={(e) => run("save", e)} className="space-y-4 border-t border-line pt-5" aria-labelledby="library-webdav">
      <h3 id="library-webdav" className="text-base font-semibold">
        {t("admin.library.webdavTitle")}
      </h3>
      <Field label={t("admin.cloud.url")} hint={t("admin.cloud.urlHint")} error={fieldError("url")}>
        {(field) => (
          <Input {...field} value={draft.url} onChange={(e) => set("url", e.target.value)} placeholder="https://cloud.example.com/remote.php/dav/files/lea/" autoComplete="off" inputMode="url" />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("admin.mail.user")} error={fieldError("user")}>
          {(field) => <Input {...field} value={draft.user} onChange={(e) => set("user", e.target.value)} autoComplete="off" />}
        </Field>
        <Field label={t("admin.cloud.password")} hint={hasPassword ? t("admin.library.secretKept") : t("admin.cloud.passwordHint")} error={fieldError("password")}>
          {(field) => <PasswordInput {...field} value={draft.password} onChange={(e) => set("password", e.target.value)} placeholder={hasPassword ? "••••••••" : ""} autoComplete="new-password" />}
        </Field>
      </div>
      <Field label={t("admin.library.folder")} hint={t("admin.library.folderHint")} error={fieldError("folder")}>
        {(field) => <Input {...field} value={draft.folder} onChange={(e) => set("folder", e.target.value)} />}
      </Field>
      <Actions connected={saved.webdav !== null} canTest={Boolean(draft.url && draft.user)} busy={busy} message={message} run={(kind) => void run(kind)} />
    </form>
  );
}
