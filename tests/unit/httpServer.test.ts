import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { raiseRequestTimeout, raiseRequestTimeoutOfServers, REQUEST_TIMEOUT_MS } from "@/lib/httpServer";
import { MAX_VIDEO_UPLOAD_MS } from "@/lib/video/receive";

describe("request timeout", () => {
  let stop: (() => void) | undefined;
  let server: http.Server | undefined;
  afterEach(async () => {
    stop?.();
    stop = undefined;
    if (server) await new Promise((resolve) => server!.close(resolve));
    server = undefined;
  });

  it("outlasts the longest video upload, unlike Node's default", () => {
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(MAX_VIDEO_UPLOAD_MS);
    expect(http.createServer().requestTimeout).toBeLessThan(MAX_VIDEO_UPLOAD_MS);
  });

  it("raises a lower timeout, keeps a higher or disabled one", () => {
    expect(raiseRequestTimeout({ requestTimeout: 300_000 })).toBe(REQUEST_TIMEOUT_MS);
    expect(raiseRequestTimeout({ requestTimeout: REQUEST_TIMEOUT_MS * 2 })).toBe(REQUEST_TIMEOUT_MS * 2);
    expect(raiseRequestTimeout({ requestTimeout: 0 })).toBe(0);
  });

  it("raises the timeout of a server it never saw created, at its first request", async () => {
    stop = raiseRequestTimeoutOfServers();
    const s = http.createServer((_request, response) => response.end("ok"));
    server = s;
    await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
    expect(s.requestTimeout).toBe(300_000);
    const response = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`);
    expect(await response.text()).toBe("ok");
    expect(s.requestTimeout).toBe(REQUEST_TIMEOUT_MS);
  });

  it("stops once told to", async () => {
    raiseRequestTimeoutOfServers()();
    const s = http.createServer((_request, response) => response.end("ok"));
    server = s;
    await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
    await (await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`)).text();
    expect(s.requestTimeout).toBe(300_000);
  });
});
