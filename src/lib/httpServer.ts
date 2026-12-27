import type { Server } from "node:http";
import diagnostics from "node:diagnostics_channel";
import { MAX_VIDEO_UPLOAD_MS } from "@/lib/video/receive";

/**
 * How long Node lets a request take to arrive, body included. Its default
 * (`server.requestTimeout`, 5 minutes) is shorter than a video upload may last
 * (lib/video/receive.ts): a 200 MB video on a 4 Mbit/s uplink takes 7 minutes,
 * and Node would cut it and the phone start again from zero, again and again.
 * A minute above the upload's own limit, so that limit is the one that ends it.
 *
 * The cost: any request's body may now trickle in for that long. Headers still
 * get Node's 60 seconds (`headersTimeout`), the video route stops slow uploads
 * itself (idle timer, minimum pace) and the photo routes stop reading after 2
 * minutes (lib/security/request.ts); the other routes take small bodies.
 */
export const REQUEST_TIMEOUT_MS = MAX_VIDEO_UPLOAD_MS + 60_000;

/** Raises the server's request timeout to REQUEST_TIMEOUT_MS; never lowers it, never enables a disabled one (0). */
export function raiseRequestTimeout(server: Pick<Server, "requestTimeout">): number {
  if (server.requestTimeout !== 0 && server.requestTimeout < REQUEST_TIMEOUT_MS) server.requestTimeout = REQUEST_TIMEOUT_MS;
  return server.requestTimeout;
}

const CHANNEL = "http.server.request.start";

/**
 * Next.js creates the HTTP server (standalone `server.js`, `next dev`) and keeps
 * it to itself. Node announces every incoming request on a diagnostics channel,
 * with its server: the first one raises that server's timeout, before Node next
 * checks its connections, so even that request gets the longer limit (Node reads
 * `requestTimeout` at every check). Returns a function that stops listening.
 */
export function raiseRequestTimeoutOfServers(): () => void {
  const done = new WeakSet<object>();
  const onRequest = (message: unknown) => {
    const server = (message as { server?: Server }).server;
    if (!server || done.has(server)) return;
    done.add(server);
    raiseRequestTimeout(server);
  };
  diagnostics.subscribe(CHANNEL, onRequest);
  return () => diagnostics.unsubscribe(CHANNEL, onRequest);
}
