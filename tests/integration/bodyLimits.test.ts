import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "photos.example.test" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
}));

const ORIGIN = "http://photos.example.test";
const KB = 1024;

/** A body sent in `chunks` pieces of `size` bytes, counting how many the server pulled. */
function streamed(chunks: number, size: number) {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled === chunks) return controller.close();
      pulled++;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
  });
  return { body, pulled: () => pulled };
}

const post = (body: BodyInit | null, headers: Record<string, string> = {}, path = "/api/test") =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { origin: ORIGIN, host: "photos.example.test", "content-type": "application/json", ...headers }, body, duplex: "half" } as RequestInit);

async function load() {
  env = await freshEnv();
  return import("@/lib/http");
}

describe("readJson", () => {
  it("reads a normal body", async () => {
    const { readJson } = await load();
    expect(await readJson(post(JSON.stringify({ a: 1, word: "été" })))).toEqual({ ok: true, body: { a: 1, word: "été" } });
  });

  it("keeps answering undefined for a body that isn't JSON, or none", async () => {
    const { readJson } = await load();
    expect(await readJson(post("{not json"))).toEqual({ ok: true, body: undefined });
    expect(await readJson(post(null))).toEqual({ ok: true, body: undefined });
  });

  it("refuses a declared Content-Length past the limit with 413, without reading the body", async () => {
    const { readJson, JSON_BODY_LIMIT } = await load();
    const stream = streamed(10, 16);
    const result = await readJson(post(stream.body, { "content-length": String(JSON_BODY_LIMIT + 1) }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(413);
    expect(await result.response.json()).toEqual({ error: "too_large" });
    expect(stream.pulled()).toBeLessThanOrEqual(1);
  });

  it("stops reading a body without Content-Length as soon as it goes past the limit", async () => {
    const { readJson, JSON_BODY_LIMIT } = await load();
    // 100 MB announced by nothing: reading must stop just past 64 KB.
    const stream = streamed(100 * 1024, KB);
    const result = await readJson(post(stream.body));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(413);
    expect(stream.pulled()).toBeLessThanOrEqual(JSON_BODY_LIMIT / KB + 2);
  });

  it("does not trust a Content-Length smaller than what is sent", async () => {
    const { readJson } = await load();
    const stream = streamed(200, KB);
    const result = await readJson(post(stream.body, { "content-length": "20" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(413);
  });

  it("lets a route ask for more room", async () => {
    const { readJson, JSON_BODY_LIMIT } = await load();
    const big = JSON.stringify({ text: "x".repeat(JSON_BODY_LIMIT) });
    expect((await readJson(post(big))).ok).toBe(false);
    expect(await readJson(post(big), 4 * JSON_BODY_LIMIT)).toEqual({ ok: true, body: { text: "x".repeat(JSON_BODY_LIMIT) } });
  });
});

describe("routes reading JSON before sign-in", () => {
  it("answer 413 to an oversized body on the admin sign-in", async () => {
    await load();
    const { POST } = await import("@/app/api/admin/login/route");
    const huge = JSON.stringify({ email: "admin", password: "x".repeat(200 * KB) });
    const res = await POST(post(huge, {}, "/api/admin/login"));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "too_large" });
  });

  it("still read a normal body", async () => {
    await load();
    const { bootstrapAdmin } = await import("@/lib/auth/admin");
    bootstrapAdmin();
    const { POST } = await import("@/app/api/admin/login/route");
    const res = await POST(post(JSON.stringify({ email: "admin", password: "wrong-password" }), {}, "/api/admin/login"));
    expect(res.status).toBe(401);
  });
});

describe("uploadCutOff", () => {
  it("answers a full memory budget as rate_limited, which the phone retries for free", async () => {
    const { uploadCutOff } = await load();
    const { ServerBusyError } = await import("@/lib/security/request");
    const res = uploadCutOff(new ServerBusyError());
    expect(res?.status).toBe(429);
    expect(res?.headers.get("retry-after")).toBe("2");
    expect(await res?.json()).toEqual({ error: "rate_limited" });
  });

  it("answers a body too slow or stalled as upload_too_slow, which counts as an attempt", async () => {
    const { uploadCutOff } = await load();
    const { UploadTooSlowError } = await import("@/lib/security/request");
    for (const reason of ["Upload too slow", "Upload stalled"]) {
      const res = uploadCutOff(new UploadTooSlowError(reason));
      expect(res?.status).toBe(400);
      expect(await res?.json()).toEqual({ error: "upload_too_slow" });
    }
  });

  it("leaves any other error to the route", async () => {
    const { uploadCutOff } = await load();
    const { BodyTooLargeError } = await import("@/lib/security/request");
    expect(uploadCutOff(new BodyTooLargeError())).toBeNull();
    expect(uploadCutOff(new Error("boom"))).toBeNull();
  });
});
