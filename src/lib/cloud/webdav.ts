import "server-only";
import type { Readable } from "node:stream";
import { config } from "@/lib/config";
import { outbound, type Network } from "./outbound";

export class WebdavError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A WebDAV folder and its login: the cloud export's settings, or the library sync's Nextcloud. */
export interface WebdavServer {
  /** The WebDAV root, with a trailing slash. */
  url: string;
  user: string;
  password: string;
  /**
   * Which addresses it may be on. Without it, the cloud export's rule: public
   * ones only, unless CLOUD_ALLOW_PRIVATE.
   */
  network?: Network;
}

// Long enough for a 25 MB original over a slow uplink; the deadline counts from the start.
const TIMEOUT_MS = 120_000;
// A video can weigh far more: at least 250 kB/s, never less than the above.
const timeoutFor = (bytes = 0) => Math.max(TIMEOUT_MS, Math.ceil(bytes / 250_000) * 1000);

/**
 * One WebDAV request. The URL is an owner's: the connection's own DNS lookup
 * checks the address it reaches (see `Network`).
 */
async function call(server: WebdavServer, method: string, path: string, body?: { stream: Readable; size: number } | string, headers: Record<string, string> = {}): Promise<number> {
  const target = new URL(path, server.url);
  // The credentials go under the configured root and nowhere else: a path that
  // resolved elsewhere (a `..` segment, a scheme-looking one) is refused outright.
  const root = new URL(server.url);
  if (target.origin !== root.origin || !target.pathname.startsWith(root.pathname)) {
    throw new WebdavError(0, "Refused a path outside the configured folder");
  }
  const res = await outbound({
    url: target,
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${server.user}:${server.password}`).toString("base64")}`, ...headers },
    body,
    network: server.network ?? (config.cloudAllowPrivate ? "any" : "public"),
    timeoutMs: timeoutFor(typeof body === "object" ? body.size : 0),
  });
  return res.status;
}

// `.` and `..` survive encodeURIComponent and are dot segments to a URL parser:
// they'd climb out of the folder. Made harmless here, refused again in `call`.
const safeSegment = (segment: string) => encodeURIComponent(/^\.+$/.test(segment) ? segment.replace(/\./g, "_") : segment);
const encodePath = (segments: string[]) => segments.map(safeSegment).join("/");

/** Creates every folder of `segments` that doesn't exist yet (MKCOL is one level at a time). */
export async function ensureFolders(server: WebdavServer, segments: string[]): Promise<void> {
  for (let i = 1; i <= segments.length; i++) {
    const status = await call(server, "MKCOL", `${encodePath(segments.slice(0, i))}/`);
    // 201 created, 405 already there (some servers answer 301 or 409 for an existing one).
    if (status === 401 || status === 403) throw new WebdavError(status, `The username or the password was refused (HTTP ${status})`);
    if (status !== 201 && status !== 405 && status !== 301) throw new WebdavError(status, `Can't create the folder ${segments.slice(0, i).join("/")} (HTTP ${status})`);
  }
}

export async function putFile(server: WebdavServer, segments: string[], file: { stream: Readable; size: number }, contentType: string): Promise<void> {
  const status = await call(server, "PUT", encodePath(segments), file, { "Content-Type": contentType });
  if (status === 401 || status === 403) throw new WebdavError(status, `The username or the password was refused (HTTP ${status})`);
  if (status === 507) throw new WebdavError(status, "The cloud storage is full (HTTP 507)");
  if (status < 200 || status >= 300) throw new WebdavError(status, `Can't upload ${segments.at(-1)} (HTTP ${status})`);
}

/** Checks the address and the login: a PROPFIND of the root, what every WebDAV client does first. */
export async function testConnection(server: WebdavServer): Promise<void> {
  const status = await call(server, "PROPFIND", "", '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>', {
    Depth: "0",
    "Content-Type": "application/xml",
  });
  if (status === 401 || status === 403) throw new WebdavError(status, `The username or the password was refused (HTTP ${status})`);
  if (status >= 300 && status < 400) throw new WebdavError(status, `This address redirects elsewhere (HTTP ${status}): use the final address, often https`);
  if (status !== 207) throw new WebdavError(status, `This address doesn't answer like a WebDAV folder (HTTP ${status})`);
}
