import "server-only";
import { parseFolder, parseWebdavUrl } from "@/lib/cloud/settings";
import { open, seal } from "@/lib/crypto/secretBox";
import { deleteSetting, readSetting, writeSetting } from "@/lib/settings";
import type { LibraryDestination, LibrarySettingsDto } from "./types";

/** An Immich server: its address (without `/api`) and an API key of the account the photos go to. */
export interface ImmichSettings {
  url: string;
  apiKey: string;
}

/** A Nextcloud or any WebDAV folder, as for the cloud export (see lib/cloud/settings.ts). */
export interface WebdavSettings {
  url: string;
  user: string;
  password: string;
  /** Folder under the root; each event gets its own folder inside. */
  folder: string;
}

const KEY: Record<LibraryDestination, string> = { immich: "library:immich", webdav: "library:webdav" };

// Secrets are sealed (lib/crypto/secretBox) like the SMTP password, the webhooks and the cloud export's.
type StoredImmich = { url: string; apiKey?: string };
type StoredWebdav = { url: string; user: string; folder: string; password?: string };

function stored<T>(destination: LibraryDestination): T | null {
  const raw = readSetting(KEY[destination]);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getImmichSettings(): ImmichSettings | null {
  const s = stored<StoredImmich>("immich");
  if (!s?.url) return null;
  return { url: s.url, apiKey: s.apiKey ? (open(s.apiKey) ?? "") : "" };
}

export function getWebdavSettings(): WebdavSettings | null {
  const s = stored<StoredWebdav>("webdav");
  if (!s?.url) return null;
  return { url: s.url, user: s.user, folder: s.folder, password: s.password ? (open(s.password) ?? "") : "" };
}

export const isConfigured = (destination: LibraryDestination): boolean => (destination === "immich" ? getImmichSettings() : getWebdavSettings()) !== null;

/** What the settings page may show: everything but the secrets. */
export function librarySettingsForForm(): LibrarySettingsDto {
  const immich = stored<StoredImmich>("immich");
  const webdav = stored<StoredWebdav>("webdav");
  return {
    immich: immich?.url ? { url: immich.url, hasApiKey: Boolean(immich.apiKey) } : null,
    webdav: webdav?.url ? { url: webdav.url, user: webdav.user, folder: webdav.folder, hasPassword: Boolean(webdav.password) } : null,
  };
}

/**
 * A saved secret is kept when the form sends none, but only for the same
 * server (and account): an owner can't point it at a server of theirs to read it.
 */
export function needsSecret(destination: "immich", input: { url: string; apiKey: string }): boolean;
export function needsSecret(destination: "webdav", input: { url: string; user: string; password: string }): boolean;
export function needsSecret(destination: LibraryDestination, input: { url: string; user?: string; apiKey?: string; password?: string }): boolean {
  if (destination === "immich") {
    const s = stored<StoredImmich>("immich");
    return !input.apiKey && Boolean(s?.apiKey) && s!.url !== input.url;
  }
  const s = stored<StoredWebdav>("webdav");
  return !input.password && Boolean(s?.password) && (s!.url !== input.url || s!.user !== input.user);
}

/** The form's values with the saved secret filled in where the form may keep it. */
export function withSavedSecret(destination: "immich", input: ImmichSettings): ImmichSettings;
export function withSavedSecret(destination: "webdav", input: WebdavSettings): WebdavSettings;
export function withSavedSecret(destination: LibraryDestination, input: ImmichSettings | WebdavSettings): ImmichSettings | WebdavSettings {
  if (destination === "immich") {
    const i = input as ImmichSettings;
    return i.apiKey || needsSecret("immich", i) ? i : { ...i, apiKey: getImmichSettings()?.apiKey ?? "" };
  }
  const w = input as WebdavSettings;
  return w.password || needsSecret("webdav", w) ? w : { ...w, password: getWebdavSettings()?.password ?? "" };
}

/**
 * Whether saving `input` points the destination somewhere else: what was sent
 * to the old place says nothing about the new one, so the sync starts over there.
 */
export function movesDestination(destination: LibraryDestination, input: { url: string; user?: string; folder?: string }): boolean {
  if (destination === "immich") {
    const s = stored<StoredImmich>("immich");
    return Boolean(s) && s!.url !== input.url;
  }
  const s = stored<StoredWebdav>("webdav");
  return Boolean(s) && (s!.url !== input.url || s!.user !== input.user || s!.folder !== input.folder);
}

export function saveImmichSettings(input: ImmichSettings): void {
  const previous = stored<StoredImmich>("immich");
  const apiKey = input.apiKey ? seal(input.apiKey) : needsSecret("immich", input) ? undefined : previous?.apiKey;
  writeSetting(KEY.immich, JSON.stringify({ url: input.url, apiKey } satisfies StoredImmich));
}

export function saveWebdavSettings(input: WebdavSettings): void {
  const previous = stored<StoredWebdav>("webdav");
  const password = input.password ? seal(input.password) : needsSecret("webdav", input) ? undefined : previous?.password;
  writeSetting(KEY.webdav, JSON.stringify({ url: input.url, user: input.user, folder: input.folder, password } satisfies StoredWebdav));
}

export function clearLibrarySettings(destination: LibraryDestination): void {
  deleteSetting(KEY[destination]);
}

/**
 * `https://photos.example.com` (or with a path, for an Immich under a
 * subfolder), without a trailing slash or `/api`: only http(s), no login in it.
 */
export function parseImmichUrl(value: unknown): string | null {
  const url = parseWebdavUrl(value);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.search || parsed.hash) return null;
  return url.replace(/\/+$/, "").replace(/\/api$/i, "");
}

type Parsed<T> = { errors: Record<string, string> } | { value: T };

/** The Immich form, checked; the key may be empty (kept, see `needsSecret`). */
export function parseImmichBody(input: unknown): Parsed<ImmichSettings> {
  const body = (input ?? {}) as Record<string, unknown>;
  const url = parseImmichUrl(body.url);
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  const errors: Record<string, string> = {};
  if (!url) errors.url = "invalid";
  if (apiKey.length > 200 || /[^\x21-\x7e]/.test(apiKey)) errors.apiKey = "invalid";
  if (Object.keys(errors).length) return { errors };
  return { value: { url: url!, apiKey } };
}

/** The Nextcloud / WebDAV form, checked; the password may be empty (kept, see `needsSecret`). */
export function parseWebdavBody(input: unknown): Parsed<WebdavSettings> {
  const body = (input ?? {}) as Record<string, unknown>;
  const url = parseWebdavUrl(body.url);
  const folder = parseFolder(body.folder ?? "");
  const user = typeof body.user === "string" ? body.user.trim().slice(0, 200) : "";
  const errors: Record<string, string> = {};
  if (!url) errors.url = "invalid";
  if (folder === null) errors.folder = "invalid";
  if (!user) errors.user = "required";
  if (Object.keys(errors).length) return { errors };
  return { value: { url: url!, user, folder: folder!, password: typeof body.password === "string" ? body.password.slice(0, 500) : "" } };
}
