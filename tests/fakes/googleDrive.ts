import { createHash } from "node:crypto";

/**
 * Just enough of Google's OAuth endpoints and the Drive v3 REST API, behind a
 * `fetch` to stub with `vi.stubGlobal("fetch", drive.fetch)`: the code flow
 * (PKCE checked), refresh and revocation of tokens, folders, listing a folder,
 * resumable uploads (new files and updates). Files live in memory.
 */
export interface FakeFile {
  id: string;
  name: string;
  parent: string;
  mimeType: string;
  content: Buffer;
}

interface Session {
  fileId?: string;
  name: string;
  parent: string;
  mimeType: string;
  size: number;
  received: Buffer;
}

const FOLDER = "application/vnd.google-apps.folder";
const SCOPE = "https://www.googleapis.com/auth/drive.file";

export function fakeGoogleDrive(options: { clientId?: string; clientSecret?: string } = {}) {
  const clientId = options.clientId ?? "client-id.apps.googleusercontent.com";
  const clientSecret = options.clientSecret ?? "client-secret";
  const files = new Map<string, FakeFile>();
  const sessions = new Map<string, Session>();
  const accessTokens = new Set<string>();
  const refreshTokens = new Set<string>();
  const revoked: string[] = [];
  let ids = 0;
  const state = {
    /** The code the next exchange accepts, and the PKCE challenge it must match. */
    code: "the-code",
    challenge: "",
    /** What the token endpoint says was granted. */
    scope: SCOPE,
    /** Seconds an access token lives. */
    expiresIn: 3600,
    refreshes: 0,
    /** Upload sessions opened (one per file actually sent). */
    uploads: 0,
    /** The next N byte uploads stop halfway and answer 503, like a connection cut short. */
    breakUploads: 0,
    /** The next N API calls answer 429 with Retry-After: 0. */
    rateLimit: 0,
    /** Where the next upload session points: Google's own host unless a test says otherwise. */
    sessionHost: "https://www.googleapis.com",
    requests: [] as { method: string; url: string }[],
  };

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  const newId = (prefix: string) => `${prefix}${++ids}`;
  const issue = () => {
    const token = newId("at-");
    accessTokens.add(token);
    return token;
  };

  /** The value of a `field = 'value'` (or `'value' in parents`) clause of a Drive query, unescaped. */
  const clause = (q: string, pattern: RegExp) => pattern.exec(q)?.[1]?.replace(/\\(.)/g, "$1");

  async function handle(url: URL, method: string, headers: Headers, body: Buffer): Promise<Response> {
    state.requests.push({ method, url: url.href });
    if (url.href === "https://oauth2.googleapis.com/token") {
      const form = new URLSearchParams(body.toString());
      if (form.get("client_id") !== clientId || form.get("client_secret") !== clientSecret) return json({ error: "invalid_client" }, 401);
      if (form.get("grant_type") === "authorization_code") {
        const verifier = form.get("code_verifier") ?? "";
        if (form.get("code") !== state.code || createHash("sha256").update(verifier).digest("base64url") !== state.challenge) return json({ error: "invalid_grant" }, 400);
        const refresh = newId("rt-");
        refreshTokens.add(refresh);
        return json({ access_token: issue(), expires_in: state.expiresIn, refresh_token: refresh, scope: state.scope, token_type: "Bearer" });
      }
      if (form.get("grant_type") === "refresh_token") {
        if (!refreshTokens.has(form.get("refresh_token") ?? "")) return json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
        state.refreshes++;
        return json({ access_token: issue(), expires_in: state.expiresIn, scope: state.scope, token_type: "Bearer" });
      }
      return json({ error: "unsupported_grant_type" }, 400);
    }
    if (url.href === "https://oauth2.googleapis.com/revoke") {
      const token = new URLSearchParams(body.toString()).get("token") ?? "";
      revoked.push(token);
      if (!refreshTokens.delete(token)) return json({ error: "invalid_token" }, 400);
      return new Response(null, { status: 200 });
    }

    // Upload sessions: the address Google handed out, no Authorization needed.
    const sessionId = url.searchParams.get("upload_id");
    if (sessionId && method === "PUT") return uploadBytes(sessionId, headers, body);

    if (!accessTokens.has((headers.get("authorization") ?? "").replace(/^Bearer /, ""))) return json({ error: { code: 401, status: "UNAUTHENTICATED" } }, 401);
    if (state.rateLimit > 0) {
      state.rateLimit--;
      return json({ error: { code: 429, errors: [{ reason: "rateLimitExceeded" }] } }, 429, { "Retry-After": "0" });
    }

    const path = url.pathname;
    if (method === "GET" && path === "/drive/v3/about") return json({ user: { emailAddress: "lea@example.test" } });
    if (method === "GET" && path === "/drive/v3/files") {
      const q = url.searchParams.get("q") ?? "";
      const name = clause(q, /name = '((?:[^'\\]|\\.)*)'/);
      const parent = clause(q, /'((?:[^'\\]|\\.)*)' in parents/);
      const folders = q.includes(`mimeType = '${FOLDER}'`);
      const noFolders = q.includes(`mimeType != '${FOLDER}'`);
      const found = [...files.values()].filter((f) => f.parent === parent && (name === undefined || f.name === name) && (!folders || f.mimeType === FOLDER) && (!noFolders || f.mimeType !== FOLDER));
      // Two per page: listing a folder has to follow nextPageToken.
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const page = found.slice(start, start + 2);
      return json({
        files: page.map((f) => ({ id: f.id, name: f.name, ...(f.mimeType === FOLDER ? {} : { size: String(f.content.length) }) })),
        ...(start + 2 < found.length ? { nextPageToken: String(start + 2) } : {}),
      });
    }
    if (method === "POST" && path === "/drive/v3/files") {
      const meta = JSON.parse(body.toString()) as { name: string; mimeType: string; parents: string[] };
      const id = newId("folder-");
      files.set(id, { id, name: meta.name, parent: meta.parents[0], mimeType: meta.mimeType, content: Buffer.alloc(0) });
      return json({ id });
    }
    if (url.searchParams.get("uploadType") === "resumable" && (path === "/upload/drive/v3/files" || path.startsWith("/upload/drive/v3/files/"))) {
      const existing = path.startsWith("/upload/drive/v3/files/") ? files.get(decodeURIComponent(path.split("/").at(-1)!)) : undefined;
      if (method === "PATCH" && !existing) return json({ error: { code: 404 } }, 404);
      const meta = JSON.parse(body.toString() || "{}") as { name?: string; parents?: string[] };
      const id = newId("upload-");
      state.uploads++;
      sessions.set(id, {
        fileId: existing?.id,
        name: existing?.name ?? meta.name ?? "untitled",
        parent: existing?.parent ?? meta.parents?.[0] ?? "root",
        mimeType: headers.get("x-upload-content-type") ?? "application/octet-stream",
        size: Number(headers.get("x-upload-content-length")),
        received: Buffer.alloc(0),
      });
      return new Response(null, { status: 200, headers: { Location: `${state.sessionHost}/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` } });
    }
    return json({ error: { code: 404 } }, 404);
  }

  function uploadBytes(id: string, headers: Headers, body: Buffer): Response {
    const session = sessions.get(id);
    if (!session) return json({ error: { code: 404 } }, 404);
    const range = headers.get("content-range");
    const incomplete = () => new Response(null, { status: 308, headers: session.received.length ? { Range: `bytes=0-${session.received.length - 1}` } : {} });
    if (range?.startsWith("bytes */")) return session.received.length === session.size ? finish(id, session) : incomplete();
    const start = range ? Number(/bytes (\d+)-/.exec(range)![1]) : 0;
    if (start !== session.received.length) return json({ error: { code: 400, message: "wrong offset" } }, 400);
    if (state.breakUploads > 0) {
      state.breakUploads--;
      session.received = Buffer.concat([session.received, body.subarray(0, Math.floor(body.length / 2))]);
      return json({ error: { code: 503 } }, 503);
    }
    session.received = Buffer.concat([session.received, body]);
    return session.received.length === session.size ? finish(id, session) : incomplete();
  }

  function finish(id: string, session: Session): Response {
    sessions.delete(id);
    const fileId = session.fileId ?? newId("file-");
    files.set(fileId, { id: fileId, name: session.name, parent: session.parent, mimeType: session.mimeType, content: session.received });
    return json({ id: fileId }, session.fileId ? 200 : 201);
  }

  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    const body = init.body === undefined || init.body === null ? Buffer.alloc(0) : Buffer.from(await new Response(init.body).arrayBuffer());
    return handle(url, init.method ?? "GET", new Headers(init.headers), body);
  };

  /** The folder path of a file, from My Drive down: `Guestroll/Albums/…/name`. */
  const pathOf = (file: FakeFile): string => {
    const parts = [file.name];
    for (let p = files.get(file.parent); p; p = files.get(p.parent)) parts.unshift(p.name);
    return parts.join("/");
  };

  return {
    clientId,
    clientSecret,
    fetch,
    files,
    revoked,
    state,
    /** Every folder and file by its path, sorted. */
    paths: () => [...files.values()].map(pathOf).sort(),
    uploaded: () => [...files.values()].filter((f) => f.mimeType !== FOLDER),
    /** Makes a refresh token the fake knows, as if connected earlier. */
    grant: (token = newId("rt-")) => (refreshTokens.add(token), token),
    /** Revokes from Google's side (the owner removed the app from their account). */
    revokeFromGoogle: (token: string) => refreshTokens.delete(token),
  };
}

export type FakeGoogleDrive = ReturnType<typeof fakeGoogleDrive>;
