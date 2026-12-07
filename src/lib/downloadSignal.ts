/**
 * A browser download (`<a download>`) says nothing to the page: not when the
 * file starts, not when the server refused it. With `?dl=<token>`, the admin's
 * download routes answer with a short-lived cookie the page polls for: `ok` once
 * the file starts, or the error code. The file itself still streams straight to
 * disk, so a 5 GB ZIP never sits in the page's memory.
 */
const TOKEN = /^[A-Za-z0-9]{8,40}$/;
const CODE = /^[a-z_]{1,40}$/;

export const DOWNLOAD_COOKIE_PREFIX = "gr_dl_";

export async function signalDownload(request: Request, response: Response): Promise<Response> {
  const token = new URL(request.url).searchParams.get("dl");
  if (!token || !TOKEN.test(token)) return response;
  let value = "ok";
  if (!response.ok) {
    const body = (await response.clone().json().catch(() => null)) as { error?: unknown } | null;
    value = typeof body?.error === "string" && CODE.test(body.error) ? body.error : "generic";
  }
  // Read by script, so not HttpOnly; it names no secret, only how the request went.
  response.headers.append("Set-Cookie", `${DOWNLOAD_COOKIE_PREFIX}${token}=${value}; Path=/; Max-Age=600; SameSite=Strict`);
  return response;
}
