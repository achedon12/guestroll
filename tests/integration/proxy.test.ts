import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

describe("proxy", () => {
  it("answers 404 to a request naming a Server Action, which the app has none of", async () => {
    env = await freshEnv();
    const { proxy } = await import("@/proxy");
    const res = proxy(new NextRequest("http://photos.example.test/", { method: "POST", headers: { "next-action": "x" } }));
    expect(res.status).toBe(404);
  });

  it("lets pages through with their security policy", async () => {
    env = await freshEnv();
    const { proxy } = await import("@/proxy");
    const res = proxy(new NextRequest("http://photos.example.test/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
  });
});
