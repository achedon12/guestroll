import "server-only";
import { headers } from "next/headers";
import { getAdmin } from "@/lib/auth/admin";
import { config } from "@/lib/config";
import { readSetting, writeSetting } from "@/lib/settings";

const LAST_ORIGIN_KEY = "last_origin";
let lastOrigin: string | undefined;

// A host name or address with an optional port: nothing that could carry a
// path, credentials or a second URL.
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

/**
 * `proto://host` when it is a plain web origin: http or https, a plausible host,
 * no credentials, path or anything else. Null otherwise.
 */
export function plainOrigin(proto: string, host: string): string | null {
  if ((proto !== "http" && proto !== "https") || host.length > 255 || !HOST.test(host)) return null;
  try {
    const url = new URL(`${proto}://${host}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Absolute base URL for links that leave the browser (QR codes, share links).
 * `PUBLIC_URL` is authoritative; the request host is a convenience for local
 * setups and is only as trustworthy as the proxy in front of the app.
 */
export async function baseUrl(): Promise<string> {
  if (config.publicUrl) return config.publicUrl;
  const h = await headers();
  const host = (config.trustProxy && h.get("x-forwarded-host")) || h.get("host") || "localhost:3000";
  const proto = (config.trustProxy && h.get("x-forwarded-proto")) || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const origin = `${proto}://${host}`;
  await rememberOrigin(proto, host);
  return origin;
}

/**
 * Remembered for the scheduler, which builds links in emails without a request.
 * Only from a signed-in admin's request, and only a plain origin: anyone else
 * can send any `Host`, and would otherwise choose where the next emails point.
 */
async function rememberOrigin(proto: string, host: string): Promise<void> {
  const origin = plainOrigin(proto, host);
  if (!origin || origin === lastOrigin) return;
  try {
    if (!(await getAdmin())) return;
    lastOrigin = origin;
    writeSetting(LAST_ORIGIN_KEY, origin);
  } catch {}
}

/** Base URL outside a request: PUBLIC_URL, else the last origin an admin used. */
export function backgroundBaseUrl(): string {
  if (config.publicUrl) return config.publicUrl;
  // Kept by an older version from any request: only a plain origin is still used.
  const stored = readSetting(LAST_ORIGIN_KEY);
  const parsed = stored?.match(/^(https?):\/\/(.+)$/);
  return (parsed && plainOrigin(parsed[1], parsed[2])) || "http://localhost:3000";
}

export async function eventUrl(slug: string): Promise<string> {
  return `${await baseUrl()}/e/${slug}`;
}
