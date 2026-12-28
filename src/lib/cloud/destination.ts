import "server-only";
import type { Readable } from "node:stream";
import { open, seal } from "@/lib/crypto/secretBox";
import { deleteSetting, readSetting, writeSetting } from "@/lib/settings";
import { Drive, googleDriveAvailable, revoke } from "./googleDrive";
import { getCloudSettings, parseFolder } from "./settings";
import { discard } from "./streams";
import { ensureFolders, putFile } from "./webdav";

/**
 * Where albums are sent: the WebDAV server of `settings.ts`, or the Google
 * Drive an owner connected. One at a time, the one picked in the settings.
 * Photos stay on Guestroll's own storage either way: this is an export.
 */
export type DestinationKind = "webdav" | "google";

type File = { stream: Readable; size: number };

/** Puts one file in the event's folder; `reopen(offset)` gives the rest of it again when an upload resumes. */
export type PutFile = (name: string, file: File, contentType: string, reopen: (start: number) => Promise<File | null>) => Promise<void>;

export interface Destination {
  kind: DestinationKind;
  /** Send each event's album on its own when it ends. */
  autoExport: boolean;
  /** Path segments of the albums' folder, under the destination's root. */
  folder: string[];
  /** Creates the folder (and its parents) when missing, and returns how to put files in it. */
  openFolder(segments: string[]): Promise<PutFile>;
}

// ---- Google Drive's settings ----

export interface GoogleDriveSettings {
  refreshToken: string;
  /** The connected account, shown in the settings. */
  email: string | null;
  folder: string;
  autoExport: boolean;
}

const GOOGLE_KEY = "cloud.google";
const DESTINATION_KEY = "cloud.destination";

type StoredGoogle = Omit<GoogleDriveSettings, "refreshToken"> & { refreshToken: string };

function storedGoogle(): StoredGoogle | null {
  const raw = readSetting(GOOGLE_KEY);
  return raw ? (JSON.parse(raw) as StoredGoogle) : null;
}

/** The connection, with its refresh token opened; null when none, or when the OAuth client is no longer set. */
export function getGoogleDriveSettings(): GoogleDriveSettings | null {
  const s = storedGoogle();
  if (!s?.refreshToken || !googleDriveAvailable()) return null;
  const refreshToken = open(s.refreshToken);
  return refreshToken ? { ...s, refreshToken } : null;
}

/** What the settings form may show: never the token. */
export function googleDriveForForm(): { available: boolean; connected: boolean; email: string | null; folder: string; autoExport: boolean } {
  const s = storedGoogle();
  return { available: googleDriveAvailable(), connected: Boolean(s?.refreshToken), email: s?.email ?? null, folder: s?.folder ?? "Guestroll", autoExport: s?.autoExport ?? false };
}

/** Keeps a new connection (sealed) and makes Google Drive the destination; the folder and switch stay as they were. */
export function connectGoogleDrive(refreshToken: string, email: string | null): void {
  const previous = storedGoogle();
  writeSetting(GOOGLE_KEY, JSON.stringify({ folder: previous?.folder ?? "Guestroll", autoExport: previous?.autoExport ?? false, email, refreshToken: seal(refreshToken) }));
  setDestination("google");
}

export function saveGoogleDriveOptions(options: { folder: string; autoExport: boolean }): void {
  const previous = storedGoogle();
  if (!previous) return;
  writeSetting(GOOGLE_KEY, JSON.stringify({ ...previous, folder: options.folder, autoExport: options.autoExport }));
  setDestination("google");
}

/** Revokes the token at Google, then forgets it whatever Google answered. */
export async function disconnectGoogleDrive(): Promise<void> {
  const s = storedGoogle();
  const token = s?.refreshToken ? open(s.refreshToken) : null;
  deleteSetting(GOOGLE_KEY);
  if (token) await revoke(token);
}

/** `{ folder, autoExport }`, checked. */
export function parseGoogleDriveBody(input: unknown) {
  const body = (input ?? {}) as Record<string, unknown>;
  const folder = parseFolder(body.folder ?? "");
  if (folder === null) return { errors: { folder: "invalid" } };
  return { value: { folder, autoExport: body.autoExport === true } };
}

// ---- Which one ----

export function setDestination(kind: DestinationKind): void {
  writeSetting(DESTINATION_KEY, kind);
}

/** The destination picked last, or the only one set up (after the other was removed); null when none is. */
export function activeDestination(): DestinationKind | null {
  const ready = { webdav: getCloudSettings() !== null, google: getGoogleDriveSettings() !== null };
  const picked = readSetting(DESTINATION_KEY) === "google" ? "google" : "webdav";
  if (ready[picked]) return picked;
  const other = picked === "google" ? "webdav" : "google";
  return ready[other] ? other : null;
}

export function getDestination(): Destination | null {
  const kind = activeDestination();
  if (kind === "webdav") {
    const cloud = getCloudSettings()!;
    return {
      kind,
      autoExport: cloud.autoExport,
      folder: cloud.folder.split("/").filter(Boolean),
      async openFolder(segments) {
        await ensureFolders(cloud, segments);
        // A PUT overwrites: sending again replaces each file.
        return (name, file, contentType) => putFile(cloud, [...segments, name], file, contentType);
      },
    };
  }
  if (kind === "google") {
    const google = getGoogleDriveSettings()!;
    const drive = new Drive(google.refreshToken);
    return {
      kind,
      autoExport: google.autoExport,
      folder: google.folder.split("/").filter(Boolean),
      async openFolder(segments) {
        const parent = await drive.folders(segments);
        const existing = await drive.files(parent);
        return async (name, file, contentType, reopen) => {
          const there = existing.get(name);
          // Already sent whole (an earlier run, or one cut short): not sent twice.
          if (there && there.size === file.size) return discard(file.stream);
          await drive.upload({ parent, name, existing: there?.id }, file, contentType, reopen);
        };
      },
    };
  }
  return null;
}
