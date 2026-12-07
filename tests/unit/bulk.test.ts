import { afterEach, describe, expect, it, vi } from "vitest";
import { BULK_CHUNK, BulkError, runBulk } from "@/lib/client/bulk";

afterEach(() => vi.unstubAllGlobals());

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("runBulk", () => {
  it("sends at most the server's cap per request and sums what changed", async () => {
    const sizes: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { action: string; ids: string[] };
        sizes.push(body.ids.length);
        expect(body.action).toBe("approve");
        return json(200, { changed: body.ids.length });
      }),
    );
    expect(await runBulk("/api/x", "approve", ids(1201))).toBe(1201);
    expect(sizes).toEqual([BULK_CHUNK, BULK_CHUNK, 201]);
  });

  it("reports the server's count, not the number of ids sent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { changed: 3 })));
    expect(await runBulk("/api/x", "hide", ids(10))).toBe(3);
  });

  it("stops at the first failing chunk and says how many were done", async () => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++call === 2 ? json(500, { error: "generic" }) : json(200, { changed: 500 }))));
    const error = await runBulk("/api/x", "approve", ids(1500)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BulkError);
    expect((error as BulkError).done).toBe(500);
    // The ids of the accepted chunk, for the list to update exactly those.
    expect((error as BulkError).sent).toEqual(ids(1500).slice(0, 500));
    expect((error as BulkError).code).toBe("generic");
    expect(call).toBe(2);
  });

  it("turns a network failure into an offline error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const error = (await runBulk("/api/x", "delete", ids(2)).catch((e: unknown) => e)) as BulkError;
    expect(error.code).toBe("offline");
    expect(error.done).toBe(0);
    expect(error.sent).toEqual([]);
  });

  it("lists the accepted chunks' ids even when the server changed fewer rows", async () => {
    let call = 0;
    // First chunk: only 120 of 500 changed (the rest were already approved), then a failure.
    vi.stubGlobal("fetch", vi.fn(async () => (++call === 2 ? json(500, { error: "generic" }) : json(200, { changed: 120 }))));
    const error = (await runBulk("/api/x", "approve", ids(900)).catch((e: unknown) => e)) as BulkError;
    expect(error.done).toBe(120);
    expect(error.sent).toHaveLength(500);
    expect(error.sent[499]).toBe("id-499");
  });
});
