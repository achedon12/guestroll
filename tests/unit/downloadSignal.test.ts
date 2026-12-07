import { describe, expect, it } from "vitest";
import { signalDownload } from "@/lib/downloadSignal";

const file = () => new Response("PDF", { headers: { "Content-Type": "application/pdf" } });
const refused = (error: string, status = 404) => Response.json({ error }, { status });

describe("signalDownload", () => {
  it("leaves a request without a token alone", async () => {
    const res = await signalDownload(new Request("http://x/api/admin/events/1/album"), file());
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toBe("PDF");
  });

  it("says ok once the file starts, without touching the file", async () => {
    const res = await signalDownload(new Request("http://x/album?layout=2&dl=abc123XYZ"), file());
    expect(res.headers.get("set-cookie")).toBe("gr_dl_abc123XYZ=ok; Path=/; Max-Age=600; SameSite=Strict");
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(await res.text()).toBe("PDF");
  });

  it("carries the error code of a refusal, and keeps the body for the caller", async () => {
    const res = await signalDownload(new Request("http://x/album?dl=abcdefgh"), refused("rate_limited", 429));
    expect(res.headers.get("set-cookie")).toContain("gr_dl_abcdefgh=rate_limited;");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
  });

  it("never echoes anything but a known shape into the cookie", async () => {
    // A token that could inject cookie attributes is ignored.
    for (const dl of ["short", "a".repeat(41), "abcdefgh;Path=/x", "abcdefgh%3B", "abc def gh"]) {
      const res = await signalDownload(new Request(`http://x/album?dl=${encodeURIComponent(dl)}`), file());
      expect(res.headers.get("set-cookie"), dl).toBeNull();
    }
    // An error that isn't a plain code, or a body that isn't JSON, reads as "generic".
    const odd = await signalDownload(new Request("http://x/album?dl=abcdefgh"), refused("Bad; Path=/"));
    expect(odd.headers.get("set-cookie")).toContain("gr_dl_abcdefgh=generic;");
    const html = await signalDownload(new Request("http://x/album?dl=abcdefgh"), new Response("<html>", { status: 500 }));
    expect(html.headers.get("set-cookie")).toContain("gr_dl_abcdefgh=generic;");
  });
});
