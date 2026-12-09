import "server-only";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { outbound } from "@/lib/cloud/outbound";
import type { ImmichSettings } from "./settings";

/**
 * Just what the sync needs of Immich's REST API (checked against Immich 3.4):
 * `POST /api/assets` to upload, `GET/POST /api/albums` and
 * `PUT /api/albums/{id}/assets` for the album, `GET /api/users/me` and
 * `GET /api/server/version` to test. The API key goes in `x-api-key`.
 *
 * Immich recognizes a file it already has (same SHA-1, same account) and
 * answers `duplicate` with the existing asset's id: sending a photo again after
 * a restart never makes a copy.
 */

export class ImmichError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const API_TIMEOUT_MS = 15_000;
// An original or a video over a slow uplink: at least 250 kB/s, never under two minutes.
const uploadTimeout = (bytes: number) => Math.max(120_000, Math.ceil(bytes / 250_000) * 1000);

export const PERMISSIONS = "asset.upload, album.create, album.read, albumAsset.create, user.read";

/**
 * The error as the owner reads it. `echo` adds the server's own short
 * `message` (Immich's errors carry one): only once the address answered as
 * Immich. Before that, nothing of whatever server sits there is repeated.
 */
function failure(status: number, body: unknown, echo: boolean): ImmichError {
  if (status === 401) return new ImmichError(status, "The API key was refused (HTTP 401)");
  if (status === 403) return new ImmichError(status, `The API key lacks a permission: give it ${PERMISSIONS} (HTTP 403)`);
  if (status >= 300 && status < 400) return new ImmichError(status, `This address redirects elsewhere (HTTP ${status}): use the final address, often https`);
  if (status === 404) return new ImmichError(status, "No Immich API at this address (HTTP 404)");
  const raw = echo ? (body as { message?: unknown } | null)?.message : undefined;
  const text = (Array.isArray(raw) ? raw.join(", ") : typeof raw === "string" ? raw : "").replace(/\s+/g, " ").slice(0, 150);
  return new ImmichError(status, `Immich answered HTTP ${status}${text ? `: ${text}` : ""}`);
}

const parse = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
};

async function api<T>(server: ImmichSettings, method: string, path: string, json?: unknown, echo = true): Promise<T> {
  const res = await outbound({
    url: new URL(`${server.url}/api${path}`),
    method,
    headers: { "x-api-key": server.apiKey, Accept: "application/json", ...(json !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
    network: "lan",
    timeoutMs: API_TIMEOUT_MS,
    keepBody: 4_000_000,
  });
  const data = parse(res.body);
  if (res.status < 200 || res.status >= 300) throw failure(res.status, data, echo);
  return data as T;
}

/**
 * `{ major, minor, patch }` (public in Immich: no key is sent). Throws when the
 * address doesn't answer like Immich, giving only the HTTP status.
 */
export async function serverVersion(server: ImmichSettings): Promise<{ major: number; minor: number; patch: number }> {
  const res = await outbound({ url: new URL(`${server.url}/api/server/version`), method: "GET", headers: { Accept: "application/json" }, network: "lan", timeoutMs: API_TIMEOUT_MS, keepBody: 10_000 });
  if (res.status >= 300 && res.status < 400) throw failure(res.status, null, false);
  const v = res.status === 200 ? (parse(res.body) as { major?: unknown; minor?: unknown; patch?: unknown } | null) : null;
  if (typeof v?.major !== "number") throw new ImmichError(res.status, `This address answered HTTP ${res.status}: it isn't an Immich server`);
  return { major: v.major, minor: Number(v.minor) || 0, patch: Number(v.patch) || 0 };
}

/** Checks the address, the key and its permissions. Its messages never repeat the server's answer. */
export async function testImmich(server: ImmichSettings): Promise<{ version: string; user: string }> {
  const version = await serverVersion(server);
  const me = await api<{ name?: unknown; email?: unknown }>(server, "GET", "/users/me", undefined, false);
  // The album is read before it's created: without album.read the sync would fail on its first photo.
  await api(server, "GET", "/albums?name=guestroll-connection-test", undefined, false);
  const user = (typeof me?.name === "string" && me.name ? me.name : typeof me?.email === "string" ? me.email : "").slice(0, 100);
  return { version: `${version.major}.${version.minor}.${version.patch}`, user };
}

/** The album named `name` the key's account owns or shares (the first one), or a new one. */
export async function findOrCreateAlbum(server: ImmichSettings, name: string): Promise<string> {
  const albums = await api<{ id?: unknown; albumName?: unknown }[]>(server, "GET", `/albums?name=${encodeURIComponent(name)}`);
  // Older servers ignore `name` and list every album: the match is made here.
  const found = Array.isArray(albums) ? albums.find((a) => a?.albumName === name && typeof a.id === "string") : undefined;
  if (found) return found.id as string;
  const created = await api<{ id?: unknown }>(server, "POST", "/albums", { albumName: name, description: "Guestroll" });
  if (typeof created?.id !== "string") throw new ImmichError(0, "Immich didn't return the new album's id");
  return created.id;
}

/** Adds the asset to the album; `missing` when the album is gone (deleted in Immich): find or make it again. */
export async function addToAlbum(server: ImmichSettings, albumId: string, assetId: string): Promise<"added" | "missing"> {
  try {
    const results = await api<{ id?: string; success?: boolean; error?: string }[]>(server, "PUT", `/albums/${encodeURIComponent(albumId)}/assets`, { ids: [assetId] });
    const result = Array.isArray(results) ? results.find((r) => r?.id === assetId) ?? results[0] : undefined;
    // Already in it is fine: the sync went this far before a restart.
    if (!result || result.success || result.error === "duplicate") return "added";
    throw new ImmichError(200, `Immich didn't add the photo to the album (${String(result.error ?? "unknown")})`);
  } catch (error) {
    // A deleted album answers 400 (`Not found or no album.read access`) or 404, depending on the version.
    if (error instanceof ImmichError && (error.status === 404 || error.status === 400)) return "missing";
    throw error;
  }
}

export interface UploadMeta {
  filename: string;
  contentType: string;
  takenAt: Date;
  /** A stable id of the file on our side: required by Immich 2 and older (`deviceAssetId`), gone from Immich 3. */
  deviceAssetId: string;
  /** Immich before 3 requires `deviceAssetId` and `deviceId`; Immich 3 removed them. */
  legacyFields: boolean;
}

const quote = (value: string) => value.replace(/["\r\n\\]/g, "_");

/** Uploads one file as a multipart stream (never whole in memory); returns Immich's asset id. */
export async function uploadAsset(server: ImmichSettings, file: { stream: Readable; size: number }, meta: UploadMeta): Promise<{ id: string; duplicate: boolean }> {
  const boundary = `----guestroll${randomBytes(12).toString("hex")}`;
  const fields: [string, string][] = [
    ["fileCreatedAt", meta.takenAt.toISOString()],
    ["fileModifiedAt", meta.takenAt.toISOString()],
    ["filename", meta.filename],
    ...(meta.legacyFields ? ([["deviceAssetId", meta.deviceAssetId], ["deviceId", "guestroll"]] as [string, string][]) : []),
  ];
  const head = Buffer.from(
    fields.map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join("") +
      `--${boundary}\r\nContent-Disposition: form-data; name="assetData"; filename="${quote(meta.filename)}"\r\nContent-Type: ${meta.contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body = Readable.from(
    (async function* () {
      yield head;
      for await (const chunk of file.stream) yield chunk as Buffer;
      yield tail;
    })(),
  );
  const res = await outbound({
    url: new URL(`${server.url}/api/assets`),
    method: "POST",
    headers: { "x-api-key": server.apiKey, Accept: "application/json", "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: { stream: body, size: head.length + file.size + tail.length },
    network: "lan",
    timeoutMs: uploadTimeout(file.size),
    keepBody: 100_000,
  });
  const data = parse(res.body) as { id?: unknown; status?: unknown } | null;
  if (res.status < 200 || res.status >= 300) throw failure(res.status, data, true);
  if (typeof data?.id !== "string") throw new ImmichError(res.status, "Immich didn't return the photo's id");
  return { id: data.id, duplicate: data.status === "duplicate" };
}
