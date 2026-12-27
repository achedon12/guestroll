import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { config } from "@/lib/config";
import { discard } from "./streams";

/**
 * Google Drive, reached with plain `fetch` over its v3 REST API: the OAuth
 * code flow (PKCE + state) that connects a Drive, the refresh of access
 * tokens, folders and resumable uploads. The scope is `drive.file` only:
 * Guestroll sees the files and folders it created, nothing else of the Drive.
 */

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";

export class GoogleDriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Offered when the operator set the OAuth client (never on a public demo). */
export const googleDriveAvailable = (): boolean => Boolean(config.googleDrive.clientId && config.googleDrive.clientSecret) && !config.demo.enabled;

// ---- Connecting: the authorization code flow ----

/** Where to send the owner's browser, and the state and PKCE verifier to keep (in an encrypted cookie) for the way back. */
export function startAuthorization(redirectUri: string): { url: string; state: string; verifier: string } {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.googleDrive.clientId,
    redirect_uri: redirectUri,
    scope: DRIVE_SCOPE,
    // A refresh token, so albums can be sent long after the owner left: and
    // asked every time, or a second connection would come back without one.
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.href, state, verifier };
}

interface TokenAnswer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function tokenRequest(params: Record<string, string>): Promise<{ status: number; body: TokenAnswer }> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.googleDrive.clientId, client_secret: config.googleDrive.clientSecret, ...params }),
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: ((await res.json().catch(() => ({}))) ?? {}) as TokenAnswer };
}

/** Trades the code Google sent back for a refresh token; refused unless Drive access (drive.file) was granted. */
export async function exchangeCode(code: string, redirectUri: string, verifier: string): Promise<{ refreshToken: string; accessToken: string }> {
  const { status, body } = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
  if (status !== 200 || !body.access_token) throw new GoogleDriveError(status, `Google refused the code (${body.error ?? `HTTP ${status}`})`);
  if (!body.refresh_token) throw new GoogleDriveError(status, "Google sent no refresh token");
  if (!(body.scope ?? "").split(" ").includes(DRIVE_SCOPE)) throw new GoogleDriveError(status, "Access to Google Drive wasn't granted");
  remember(body.refresh_token, body.access_token, body.expires_in);
  return { refreshToken: body.refresh_token, accessToken: body.access_token };
}

/** Revokes the refresh token at Google (and with it every access token it gave). False when Google didn't confirm it. */
export async function revoke(refreshToken: string): Promise<boolean> {
  forget(refreshToken);
  try {
    const res = await fetch(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    // 400 `invalid_token`: already revoked from the Google account, which is what we wanted.
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}

// ---- Access tokens, refreshed as needed ----

const cache = globalThis as unknown as { guestrollDriveTokens?: Map<string, { token: string; expiresAt: number }> };
const tokens = () => (cache.guestrollDriveTokens ??= new Map());
const keyOf = (refreshToken: string) => createHash("sha256").update(refreshToken).digest("hex");

function remember(refreshToken: string, accessToken: string, expiresIn = 3600): void {
  tokens().set(keyOf(refreshToken), { token: accessToken, expiresAt: Date.now() + expiresIn * 1000 });
}

function forget(refreshToken: string): void {
  tokens().delete(keyOf(refreshToken));
}

/** A valid access token: the one in memory while it has five minutes left, a fresh one otherwise. */
export async function accessToken(refreshToken: string): Promise<string> {
  const cached = tokens().get(keyOf(refreshToken));
  if (cached && cached.expiresAt - Date.now() > 5 * 60_000) return cached.token;
  const { status, body } = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
  if (body.error === "invalid_grant") throw new GoogleDriveError(status, "Google Drive access was revoked or has expired: connect it again in the settings");
  if (status !== 200 || !body.access_token) throw new GoogleDriveError(status, `Google refused to renew the access (${body.error ?? `HTTP ${status}`})`);
  remember(refreshToken, body.access_token, body.expires_in);
  return body.access_token;
}

// ---- The Drive API ----

/** A Drive connection: the refresh token, turned into access tokens on demand. */
export class Drive {
  constructor(private readonly refreshToken: string) {}

  /**
   * One API call, retried on 429 and 5xx (Google's quotas answer those) after
   * Retry-After or a growing delay. Never follows a redirect: the token goes to
   * Google's API and nowhere else.
   */
  private async call(url: string, init: { method?: string; json?: unknown; headers?: Record<string, string> } = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken(this.refreshToken);
      const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: { Authorization: `Bearer ${token}`, ...(init.json !== undefined ? { "Content-Type": "application/json; charset=UTF-8" } : {}), ...init.headers },
        body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 401 && attempt === 0) {
        // Revoked or expired early: one new token, then the answer stands.
        forget(this.refreshToken);
        continue;
      }
      if ((res.status === 429 || res.status >= 500 || (res.status === 403 && (await rateLimited(res.clone())))) && attempt < 4) {
        await sleep(retryDelay(res, attempt));
        continue;
      }
      return res;
    }
  }

  private async json<T>(url: string, init: Parameters<Drive["call"]>[1], what: string): Promise<T> {
    const res = await this.call(url, init);
    if (!res.ok) throw await driveError(res, what);
    return (await res.json()) as T;
  }

  /** The connected account's address, to show which Drive albums go to. */
  async account(): Promise<string | null> {
    const about = await this.json<{ user?: { emailAddress?: string } }>(`${API}/about?fields=user(emailAddress)`, {}, "read the account");
    return about.user?.emailAddress ?? null;
  }

  /**
   * The folder `name` in `parent` (`root` for My Drive), created when missing.
   * With `drive.file`, only folders Guestroll created are found: a folder of
   * the same name the owner made by hand is left alone.
   */
  async folder(name: string, parent: string): Promise<string> {
    const q = `name = '${escapeQuery(name)}' and mimeType = '${FOLDER}' and '${escapeQuery(parent)}' in parents and trashed = false`;
    const found = await this.json<{ files: { id: string }[] }>(`${API}/files?${new URLSearchParams({ q, fields: "files(id)", pageSize: "1", spaces: "drive" })}`, {}, `find the folder ${name}`);
    if (found.files[0]) return found.files[0].id;
    const created = await this.json<{ id: string }>(`${API}/files?fields=id`, { method: "POST", json: { name, mimeType: FOLDER, parents: [parent] } }, `create the folder ${name}`);
    return created.id;
  }

  /** Every folder of `segments` from My Drive down, created when missing: the last one's id. */
  async folders(segments: string[]): Promise<string> {
    let parent = "root";
    for (const segment of segments) parent = await this.folder(segment, parent);
    return parent;
  }

  /** The files already in a folder, by name: a second export updates them instead of adding copies. */
  async files(folderId: string): Promise<Map<string, { id: string; size: number }>> {
    const out = new Map<string, { id: string; size: number }>();
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ q: `'${escapeQuery(folderId)}' in parents and trashed = false and mimeType != '${FOLDER}'`, fields: "nextPageToken,files(id,name,size)", pageSize: "1000", spaces: "drive" });
      if (pageToken) params.set("pageToken", pageToken);
      const page = await this.json<{ nextPageToken?: string; files: { id: string; name: string; size?: string }[] }>(`${API}/files?${params}`, {}, "list the folder");
      for (const f of page.files) if (!out.has(f.name)) out.set(f.name, { id: f.id, size: Number(f.size ?? -1) });
      pageToken = page.nextPageToken;
    } while (pageToken);
    return out;
  }

  /**
   * Uploads a file with a resumable session: one request opens it, the bytes
   * follow in one stream. When that stream breaks (a network error, a 5xx),
   * Google says how much it got and the rest is sent from there, from
   * `reopen(offset)`. `existing` replaces that file's content (same id, same
   * name) instead of creating a second one.
   */
  async upload(
    target: { parent: string; name: string; existing?: string },
    file: { stream: Readable; size: number },
    contentType: string,
    reopen: (start: number) => Promise<{ stream: Readable; size: number } | null>,
  ): Promise<void> {
    const res = await this.call(target.existing ? `${UPLOAD}/files/${encodeURIComponent(target.existing)}?uploadType=resumable` : `${UPLOAD}/files?uploadType=resumable&fields=id`, {
      method: target.existing ? "PATCH" : "POST",
      json: target.existing ? {} : { name: target.name, parents: [target.parent] },
      headers: { "X-Upload-Content-Type": contentType, "X-Upload-Content-Length": String(file.size) },
    });
    if (!res.ok) {
      discard(file.stream);
      throw await driveError(res, `upload ${target.name}`);
    }
    const session = uploadSession(res.headers.get("location"));
    let body: { stream: Readable; size: number } | null = file;
    let offset = 0;
    for (let attempt = 0; ; attempt++) {
      const status = await sendBytes(session, body, offset, file.size, contentType).catch(() => 0);
      // Whatever Google answered, this stream is done: a resume reopens the file.
      discard(body.stream);
      if (status === 200 || status === 201) return;
      // 404/410: the session expired (a week) or was cancelled; 4xx: refused for good.
      if (status >= 400 && status < 500) throw new GoogleDriveError(status, `Can't upload ${target.name} (HTTP ${status})`);
      if (attempt >= 3) throw new GoogleDriveError(status, `Can't upload ${target.name}: the connection to Google Drive kept breaking`);
      await sleep(1000 * 2 ** attempt);
      const got = await received(session, file.size);
      if (got === "done") return;
      offset = got;
      body = await reopen(offset);
      if (!body) throw new GoogleDriveError(0, `${target.name} disappeared from the storage while it was being sent`);
    }
  }

  /** Checks the connection: the account answers, and the albums' folder exists (created when missing). */
  async test(folder: string[]): Promise<string | null> {
    const email = await this.account();
    if (folder.length) await this.folders(folder);
    return email;
  }
}

/** Drive queries quote with `'`: a name may hold quotes and backslashes. */
const escapeQuery = (value: string) => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(res: Response, attempt: number): number {
  const after = Number(res.headers.get("retry-after"));
  return Number.isFinite(after) && after >= 0 && res.headers.has("retry-after") ? Math.min(after, 60) * 1000 : Math.min(1000 * 2 ** attempt, 16_000);
}

async function rateLimited(res: Response): Promise<boolean> {
  const reason = await errorReason(res);
  return reason === "rateLimitExceeded" || reason === "userRateLimitExceeded";
}

async function errorReason(res: Response): Promise<string | undefined> {
  const body = (await res.json().catch(() => null)) as { error?: { errors?: { reason?: string }[]; status?: string } } | null;
  return body?.error?.errors?.[0]?.reason ?? body?.error?.status;
}

async function driveError(res: Response, what: string): Promise<GoogleDriveError> {
  const reason = await errorReason(res);
  if (res.status === 401) return new GoogleDriveError(401, "Google refused the access (HTTP 401): connect Google Drive again in the settings");
  if (reason === "storageQuotaExceeded") return new GoogleDriveError(res.status, "The Google Drive is full");
  return new GoogleDriveError(res.status, `Can't ${what} on Google Drive (HTTP ${res.status}${reason ? `, ${reason}` : ""})`);
}

/**
 * The upload session's address, from Google's answer: only ever an https one
 * on Google's API hosts, so a bad answer can't send the photo (or a token) elsewhere.
 */
function uploadSession(location: string | null): URL {
  let url: URL | null = null;
  try {
    url = location ? new URL(location) : null;
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:" || !(url.hostname === "www.googleapis.com" || url.hostname.endsWith(".googleapis.com"))) {
    throw new GoogleDriveError(0, "Google Drive answered with an unexpected upload address");
  }
  return url;
}

// Long enough for a 25 MB original over a slow uplink, and at least 250 kB/s for a video, like the WebDAV export.
const uploadTimeout = (bytes: number) => Math.max(120_000, Math.ceil(bytes / 250_000) * 1000);

/** Sends `body` (the bytes from `offset` to the end) into the session; the status Google answered. */
async function sendBytes(session: URL, body: { stream: Readable; size: number }, offset: number, total: number, contentType: string): Promise<number> {
  const res = await fetch(session, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(body.size),
      ...(offset > 0 ? { "Content-Range": `bytes ${offset}-${total - 1}/${total}` } : {}),
    },
    body: Readable.toWeb(body.stream) as unknown as BodyInit,
    duplex: "half",
    redirect: "manual",
    signal: AbortSignal.timeout(uploadTimeout(body.size)),
  } as RequestInit);
  await res.arrayBuffer().catch(() => undefined);
  return res.status;
}

/** How many bytes the session holds (`Range: bytes=0-N` on a 308), or "done" when it already has them all. */
async function received(session: URL, total: number): Promise<number | "done"> {
  const res = await fetch(session, { method: "PUT", headers: { "Content-Range": `bytes */${total}`, "Content-Length": "0" }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  await res.arrayBuffer().catch(() => undefined);
  if (res.status === 200 || res.status === 201) return "done";
  if (res.status !== 308) throw new GoogleDriveError(res.status, `Google Drive lost the upload (HTTP ${res.status})`);
  const end = /bytes=0-(\d+)/.exec(res.headers.get("range") ?? "")?.[1];
  return end === undefined ? 0 : Number(end) + 1;
}
