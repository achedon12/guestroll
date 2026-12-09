import { describe, expect, it } from "vitest";
import { addressKind, assertLibraryHost, assertPublicHost, isInternalAddress, libraryLookup, libraryRefusal, publicLookup } from "@/lib/security/addresses";

describe("internal addresses", () => {
  it("knows the host, the local network and cloud metadata", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.5", "192.168.1.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd12:3456::1", "fe80::1", "ff02::1"]) {
      expect(isInternalAddress(ip), ip).toBe(true);
    }
  });

  it("sees IPv4 hidden inside IPv6, in every spelling", () => {
    // URL() turns [::ffff:10.0.0.1] into ::ffff:a00:1: matching the dotted text missed it.
    for (const ip of ["::ffff:10.0.0.1", "::ffff:a00:1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe", "::10.0.0.1", "64:ff9b::a00:1", "64:ff9b::127.0.0.1", "2002:a00:1::1", "2002:7f00:1::"]) {
      expect(isInternalAddress(ip), ip).toBe(true);
    }
    for (const ip of ["::ffff:8.8.8.8", "::ffff:808:808", "64:ff9b::808:808", "2002:808:808::1"]) {
      expect(isInternalAddress(ip), ip).toBe(false);
    }
  });

  it("lets public addresses through", () => {
    for (const ip of ["1.1.1.1", "142.250.74.14", "172.32.0.1", "2606:4700:4700::1111"]) {
      expect(isInternalAddress(ip), ip).toBe(false);
    }
  });

  it("refuses internal hosts written in a URL, however they are spelled", () => {
    for (const url of ["http://127.0.0.1:9900/apply", "http://[::1]/x", "http://169.254.169.254/latest", "http://[::ffff:10.0.0.1]/", "http://0x7f.1/", "http://2130706433/"]) {
      expect(() => assertPublicHost(new URL(url)), url).toThrow("WEBHOOK_ALLOW_PRIVATE");
    }
    expect(() => assertPublicHost(new URL("https://1.1.1.1/hook"))).not.toThrow();
    expect(() => assertPublicHost(new URL("https://ntfy.sh/topic"))).not.toThrow();
  });

  it("sorts addresses for the library sync, IPv4 inside IPv6 included", () => {
    const expected: Record<string, string[]> = {
      public: ["1.1.1.1", "142.250.74.14", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"],
      lan: ["10.1.2.3", "172.20.0.5", "192.168.1.10", "100.64.0.1", "fd12:3456::1", "::ffff:192.168.1.10", "::ffff:ac14:5", "64:ff9b::a00:1", "2002:c0a8:10a::1"],
      loopback: ["127.0.0.1", "127.9.9.9", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::"],
      forbidden: ["169.254.169.254", "0.0.0.0", "0.1.2.3", "::", "fe80::1", "ff02::1", "224.0.0.1", "255.255.255.255", "100.100.100.200", "fd00:ec2::254", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1", "not-an-ip"],
    };
    for (const [kind, ips] of Object.entries(expected)) for (const ip of ips) expect(addressKind(ip), ip).toBe(kind);
  });

  it("the library sync refuses loopback and link-local by default, the LAN only when told to", () => {
    const byDefault = { lan: true, loopback: false };
    expect(libraryRefusal("192.168.1.20", byDefault)).toBeNull();
    expect(libraryRefusal("172.18.0.3", byDefault)).toBeNull();
    expect(libraryRefusal("1.1.1.1", byDefault)).toBeNull();
    expect(libraryRefusal("127.0.0.1", byDefault)).toBe("loopback");
    expect(libraryRefusal("169.254.169.254", { lan: true, loopback: true })).toBe("forbidden");
    expect(libraryRefusal("127.0.0.1", { lan: false, loopback: true })).toBeNull();
    expect(libraryRefusal("10.0.0.5", { lan: false, loopback: false })).toBe("lan");

    expect(() => assertLibraryHost(new URL("http://169.254.169.254/latest"), byDefault)).toThrow("link-local or reserved");
    expect(() => assertLibraryHost(new URL("http://[::ffff:169.254.169.254]/"), byDefault)).toThrow("link-local or reserved");
    expect(() => assertLibraryHost(new URL("http://0.0.0.0:2283/"), byDefault)).toThrow("link-local or reserved");
    expect(() => assertLibraryHost(new URL("http://127.0.0.1:2283/"), byDefault)).toThrow("LIBRARY_ALLOW_LOOPBACK=true");
    expect(() => assertLibraryHost(new URL("http://[::1]:2283/"), byDefault)).toThrow("LIBRARY_ALLOW_LOOPBACK=true");
    expect(() => assertLibraryHost(new URL("http://192.168.1.20:2283/"), { lan: false, loopback: false })).toThrow("LIBRARY_ALLOW_LAN=false");
    expect(() => assertLibraryHost(new URL("http://192.168.1.20:2283"), byDefault)).not.toThrow();
  });

  it("the library sync checks names at connection time, on every address they resolve to", async () => {
    const lookupError = (network: { lan: boolean; loopback: boolean }) =>
      new Promise<unknown>((resolve) => libraryLookup(network)("localhost", {}, (err: unknown) => resolve(err)));
    expect(String(await lookupError({ lan: true, loopback: false }))).toContain("LIBRARY_ALLOW_LOOPBACK=true");
    expect(await lookupError({ lan: true, loopback: true })).toBeNull();
  });

  it("refuses a name that resolves to an internal address, at connection time", async () => {
    const error = await new Promise((resolve) => publicLookup("localhost", {}, (err) => resolve(err)));
    expect(String(error)).toContain("WEBHOOK_ALLOW_PRIVATE");
  });
});
