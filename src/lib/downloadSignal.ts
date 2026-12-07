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

const cookie = (token: string, value: string) =>
  // Read by script, so not HttpOnly; it names no secret, only how the request went.
  `${DOWNLOAD_COOKIE_PREFIX}${token}=${value}; Path=/; Max-Age=600; SameSite=Strict`;

/**
 * A refusal is answered `204 No Content` with the cookie alone: given an error
 * body, the browser would save it as the "download" (an `album.json` in the
 * Downloads folder). Without a valid `dl`, the route's answer is unchanged.
 */
export async function signalDownload(request: Request, response: Response): Promise<Response> {
  const token = new URL(request.url).searchParams.get("dl");
  if (!token || !TOKEN.test(token)) return response;
  if (response.ok) {
    response.headers.append("Set-Cookie", cookie(token, "ok"));
    return response;
  }
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  const value = typeof body?.error === "string" && CODE.test(body.error) ? body.error : "generic";
  return new Response(null, { status: 204, headers: { "Set-Cookie": cookie(token, value), "Cache-Control": "no-store" } });
}
