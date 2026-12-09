import "server-only";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Readable } from "node:stream";
import { config } from "@/lib/config";
import { assertLibraryHost, assertPublicHost, libraryLookup, publicLookup } from "@/lib/security/addresses";

/**
 * Which addresses an owner's URL may reach:
 * - `public`: the internet only (webhooks, the cloud export by default);
 * - `lan`: the library sync's rule: private networks too unless
 *   LIBRARY_ALLOW_LAN=false, the loopback only with LIBRARY_ALLOW_LOOPBACK=true,
 *   never link-local (cloud metadata) or reserved ranges;
 * - `any`: no check (`CLOUD_ALLOW_PRIVATE=true`).
 */
export type Network = "public" | "lan" | "any";

const libraryNetwork = () => ({ lan: config.libraryAllowLan, loopback: config.libraryAllowLoopback });

export interface OutboundRequest {
  url: URL;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer | { stream: Readable; size: number };
  network: Network;
  /** Counted from the start, DNS included: a server trickling a byte at a time can't hold the queue. */
  timeoutMs: number;
  /** The answer's body is kept up to this size (an API's JSON), the rest is drained. 0 keeps nothing. */
  keepBody?: number;
}

export interface OutboundResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/**
 * One request with node:http(s), whose `lookup` checks the address it connects
 * to (a name can't answer differently between a check and the connection).
 * Redirects are never followed, so a server can't bounce a request to an
 * address it may not reach: the caller sees the 3xx and reports it.
 */
export function outbound({ url, method, headers = {}, body, network, timeoutMs, keepBody = 0 }: OutboundRequest): Promise<OutboundResponse> {
  return new Promise((resolve, reject) => {
    try {
      if (network === "public") assertPublicHost(url);
      if (network === "lan") assertLibraryHost(url, libraryNetwork());
    } catch (error) {
      return reject(error);
    }
    const size = typeof body === "string" ? Buffer.byteLength(body) : Buffer.isBuffer(body) ? body.length : body?.size;
    const lookup = network === "public" ? publicLookup : network === "lan" ? libraryLookup(libraryNetwork()) : undefined;
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const timedOut = () => req.destroy(new Error(`${url.host} didn't answer in time`));
    const req = send(url, { method, headers: { ...(size !== undefined ? { "Content-Length": size } : {}), ...headers }, timeout: timeoutMs, ...(lookup ? { lookup } : {}) }, (res) => {
      const chunks: Buffer[] = [];
      let kept = 0;
      res.on("data", (chunk: Buffer) => {
        if (kept >= keepBody) return;
        chunks.push(chunk);
        kept += chunk.length;
      });
      res.on("error", reject);
      res.on("end", () => {
        clearTimeout(deadline);
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).subarray(0, keepBody) });
      });
    });
    const deadline = setTimeout(timedOut, timeoutMs);
    req.on("timeout", timedOut);
    req.on("error", (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    req.on("close", () => clearTimeout(deadline));
    if (typeof body === "string" || Buffer.isBuffer(body)) req.end(body);
    else if (body) body.stream.on("error", (e) => req.destroy(e)).pipe(req);
    else req.end();
  });
}
