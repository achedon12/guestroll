import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
let requestHeaders = new Headers();
let signedIn = false;

afterEach(() => {
  env?.cleanup();
  env = undefined;
  signedIn = false;
  vi.doUnmock("@/lib/auth/admin");
});

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders,
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
}));

async function load(extra: Record<string, string> = {}) {
  env = await freshEnv({ PUBLIC_URL: "", TRUST_PROXY: "false", ...extra });
  vi.doMock("@/lib/auth/admin", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getAdmin: async () => (signedIn ? { id: "a", username: "admin", name: "Admin", email: null, role: "owner", scope: { all: true } } : null),
  }));
  return import("@/lib/urls");
}

const from = (host: string) => {
  requestHeaders = new Headers({ host });
};

describe("plainOrigin", () => {
  it("accepts plain web origins only", async () => {
    const { plainOrigin } = await load();
    expect(plainOrigin("https", "photos.example.com")).toBe("https://photos.example.com");
    expect(plainOrigin("http", "localhost:3000")).toBe("http://localhost:3000");
    expect(plainOrigin("http", "192.168.1.20:8080")).toBe("http://192.168.1.20:8080");
    expect(plainOrigin("http", "[::1]:3000")).toBe("http://[::1]:3000");
    expect(plainOrigin("javascript", "example.com")).toBeNull();
    expect(plainOrigin("https", "user:pass@example.com")).toBeNull();
    expect(plainOrigin("https", "example.com/path")).toBeNull();
    expect(plainOrigin("https", "example.com?x=1")).toBeNull();
    expect(plainOrigin("https", "example.com#x")).toBeNull();
    expect(plainOrigin("https", "exa mple.com")).toBeNull();
    expect(plainOrigin("https", "")).toBeNull();
  });
});

describe("the origin remembered for emails", () => {
  it("is not taken from a request without an admin session", async () => {
    const { baseUrl, backgroundBaseUrl } = await load();
    from("attacker.example");
    // The page itself still links to the address it was asked on.
    expect(await baseUrl()).toBe("https://attacker.example");
    expect(backgroundBaseUrl()).toBe("http://localhost:3000");
  });

  it("is taken from a signed-in admin's request", async () => {
    const { baseUrl, backgroundBaseUrl } = await load();
    signedIn = true;
    from("photos.example.com");
    await baseUrl();
    expect(backgroundBaseUrl()).toBe("https://photos.example.com");
    // A guest on another host afterwards changes nothing.
    signedIn = false;
    from("attacker.example");
    await baseUrl();
    expect(backgroundBaseUrl()).toBe("https://photos.example.com");
  });

  it("ignores an admin request whose host isn't a plain host", async () => {
    const { baseUrl, backgroundBaseUrl } = await load();
    signedIn = true;
    from("evil.example/phish?");
    await baseUrl();
    expect(backgroundBaseUrl()).toBe("http://localhost:3000");
  });

  it("drops a stored value that isn't a plain origin", async () => {
    const { backgroundBaseUrl } = await load();
    const { writeSetting } = await import("@/lib/settings");
    writeSetting("last_origin", "https://user@evil.example");
    expect(backgroundBaseUrl()).toBe("http://localhost:3000");
    writeSetting("last_origin", "https://photos.example.com");
    expect(backgroundBaseUrl()).toBe("https://photos.example.com");
  });

  it("is PUBLIC_URL whenever it is set", async () => {
    const { baseUrl, backgroundBaseUrl } = await load({ PUBLIC_URL: "https://set.example" });
    signedIn = true;
    from("other.example");
    expect(await baseUrl()).toBe("https://set.example");
    expect(backgroundBaseUrl()).toBe("https://set.example");
  });
});
