import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { ADMIN_EMAIL, ADMIN_PASSWORD, admin, client, createEvent, joinAndUpload } from "../helpers";

test.describe("admin API", () => {
  test("every admin route refuses an anonymous visitor", async ({ baseURL }) => {
    const anon = await client(baseURL!);
    for (const path of ["/api/admin/events", "/api/admin/stats"]) expect((await anon.get(path)).status()).toBe(401);
    expect((await anon.post("/api/admin/events", { data: { name: "x" } })).status()).toBe(401);
    expect((await anon.post("/api/admin/password", { data: {} })).status()).toBe(401);
  });

  test("an anonymous visitor reaches no admin page or route, with or without a download token", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const anon = await client(baseURL!);
    const pages = ["/admin", "/admin/events", "/admin/events/new", `/admin/events/${event.id}?tab=share`, `/admin/events/${event.id}/poster`, `/admin/events/${event.id}/wall`, ...["account", "team", "notifications", "data", "system"].map((a) => `/admin/settings/${a}`)];
    for (const path of pages) {
      const res = await anon.get(path, { maxRedirects: 0 });
      expect([303, 307, 308], path).toContain(res.status());
      expect(res.headers().location, path).toContain("/admin/login");
    }
    const routes = [
      "/api/admin/me",
      "/api/admin/accounts",
      "/api/admin/mail",
      "/api/admin/webhooks",
      "/api/admin/cloud",
      "/api/admin/backup",
      "/api/admin/updates",
      `/api/admin/events/${event.id}`,
      `/api/admin/events/${event.id}/photos?counts=1`,
      `/api/admin/events/${event.id}/photos?ids=1`,
      `/api/admin/events/${event.id}/messages`,
      `/api/admin/events/${event.id}/shares`,
      `/api/admin/events/${event.id}/spots`,
      `/api/admin/events/${event.id}/qr`,
    ];
    for (const path of routes) expect((await anon.get(path)).status(), path).toBe(401);
    // The download routes refuse too: without a token, 401; with one, "no content" (nothing to
    // save in Downloads) and the reason in the token's cookie.
    for (const path of [`/api/admin/events/${event.id}/archive`, `/api/admin/events/${event.id}/books/00000000-0000-4000-8000-000000000000`, "/api/admin/backup?download=1"]) {
      expect((await anon.get(path)).status(), path).toBe(401);
      const res = await anon.get(`${path}${path.includes("?") ? "&" : "?"}dl=abcdefgh123`);
      expect(res.status(), path).toBe(204);
      expect(await res.body(), path).toHaveLength(0);
      expect(res.headers()["set-cookie"], path).toContain("gr_dl_abcdefgh123=unauthorized");
    }
  });

  test("login checks the email and password, and logout ends the session", async ({ baseURL }) => {
    const api = await client(baseURL!);
    expect((await api.post("/api/admin/login", { data: { email: ADMIN_EMAIL, password: "wrong" } })).status()).toBe(401);
    expect((await api.post("/api/admin/login", { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } })).status()).toBe(200);
    expect((await api.get("/api/admin/events")).status()).toBe(200);
    await api.post("/api/admin/logout");
    expect((await api.get("/api/admin/events")).status()).toBe(401);
  });

  test("the password is managed by ADMIN_PASSWORD here, so it can't be changed", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const res = await host.post("/api/admin/password", { data: { current: ADMIN_PASSWORD, next: "another-long-password" } });
    expect(res.status()).toBe(403);
  });

  test("events are validated, created, updated and deleted", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const bad = await host.post("/api/admin/events", { data: { name: "x", accentColor: "red", accessCode: "123" } });
    expect(bad.status()).toBe(400);
    expect(Object.keys((await bad.json()).details).sort()).toEqual(["accentColor", "accessCode", "name"]);

    const event = await createEvent(host, { name: "Summer party", defaultLocale: "it" });
    const patched = await host.patch(`/api/admin/events/${event.id}`, { data: { description: "Ciao", maxPhotosPerGuest: 5 } });
    expect((await patched.json()).event).toMatchObject({ description: "Ciao", maxPhotosPerGuest: 5, defaultLocale: "it" });

    const list = (await (await host.get("/api/admin/events")).json()).events;
    expect(list.some((e: { id: string }) => e.id === event.id)).toBe(true);

    expect((await host.delete(`/api/admin/events/${event.id}`)).status()).toBe(200);
    expect((await host.get(`/api/admin/events/${event.id}`)).status()).toBe(404);
  });

  test("a new link makes the old QR code useless", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const rotated = (await (await host.post(`/api/admin/events/${event.id}/rotate`)).json()).event;
    expect(rotated.slug).not.toBe(event.slug);
    const guest = await client(baseURL!);
    expect((await guest.post(`/api/e/${event.slug}/join`)).status()).toBe(404);
    expect((await guest.post(`/api/e/${rotated.slug}/join`)).status()).toBe(200);
  });

  test("QR codes export as PNG at the asked size and as SVG", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const png = await host.get(`/api/admin/events/${event.id}/qr?size=512`);
    expect(png.headers()["content-type"]).toBe("image/png");
    expect((await sharp(await png.body()).metadata()).width).toBe(512);
    const svg = await host.get(`/api/admin/events/${event.id}/qr?format=svg&download=1`);
    expect(svg.headers()["content-type"]).toBe("image/svg+xml");
    expect(svg.headers()["content-disposition"]).toContain("attachment");
    expect(await svg.text()).toMatch(/^<svg /);
  });

  test("a logo must be a raster image, and is then public with the slug", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const svg = await host.post(`/api/admin/events/${event.id}/logo`, {
      multipart: { logo: { name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') } },
    });
    expect(svg.status()).toBe(415);
    const png = await sharp({ create: { width: 200, height: 200, channels: 4, background: "#ffc72c" } }).png().toBuffer();
    const ok = await host.post(`/api/admin/events/${event.id}/logo`, { multipart: { logo: { name: "l.png", mimeType: "image/png", buffer: png } } });
    const version = (await ok.json()).event.logoVersion;
    expect(version).toBeGreaterThan(0);
    const anon = await client(baseURL!);
    const logo = await anon.get(`/api/e/${event.slug}/logo?v=${version}`);
    expect(logo.status()).toBe(200);
    expect(logo.headers()["content-type"]).toBe("image/png");
    expect((await host.delete(`/api/admin/events/${event.id}/logo`)).ok()).toBe(true);
    expect((await anon.get(`/api/e/${event.slug}/logo?v=${version}`)).status()).toBe(404);
  });

  test("the ZIP holds the visible photos, or all of them with ?all=1", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    const ids = await joinAndUpload(guest, event.slug, 3);
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "hide", ids: [ids[0]] } });
    const count = (zip: Buffer) => {
      let n = 0;
      for (let i = 0; i < zip.length - 4; i++) if (zip.readUInt32LE(i) === 0x02014b50) n++;
      return n;
    };
    const visible = await host.get(`/api/admin/events/${event.id}/archive`);
    expect(visible.headers()["content-type"]).toBe("application/zip");
    expect(count(await visible.body())).toBe(2);
    expect(count(await (await host.get(`/api/admin/events/${event.id}/archive?all=1`)).body())).toBe(3);
    expect((await guest.get(`/api/admin/events/${event.id}/archive`)).status()).toBe(401);
  });

  test("a photo sent without its frame is framed by the server, and the ZIP can hold it as sent", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { frame: "print" });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const shot = () => sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 220, g: 30, b: 30 } } }).jpeg().toBuffer();
    // Today's pages send the photo as taken and let the server draw the frame.
    const sent = await guest.post(`/api/e/${event.slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await shot() }, unframed: "1", lang: "fr" } });
    expect(sent.status()).toBe(201);
    // A page loaded before drew the frame on the phone and says nothing: kept as it came.
    const old = await guest.post(`/api/e/${event.slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await shot() } } });
    expect(old.status()).toBe(201);

    const size = async (id: string, variant: string) => {
      const meta = await sharp(await (await host.get(`/api/media/${id}?v=${variant}`)).body()).metadata();
      return [meta.width, meta.height];
    };
    const framedId = (await sent.json()).photo.id;
    const [width, height] = await size(framedId, "original");
    // 640×480 plus the print border: wider, and taller still at the bottom.
    expect(width).toBeGreaterThan(640);
    expect(height! - 480).toBeGreaterThan(width! - 640);
    expect(await size(framedId, "display")).toEqual([width, height]);
    expect(await size((await old.json()).photo.id, "original")).toEqual([640, 480]);

    /** Every file of a ZIP, read from its central directory (the photos are stored, not deflated). */
    const files = (zip: Buffer) => {
      const out: Buffer[] = [];
      for (let i = 0; i < zip.length - 46; i++) {
        if (zip.readUInt32LE(i) !== 0x02014b50) continue;
        const local = zip.readUInt32LE(i + 42);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        out.push(zip.subarray(start, start + zip.readUInt32LE(i + 20)));
      }
      return out;
    };
    const sizes = async (query: string) => {
      const res = await host.get(`/api/admin/events/${event.id}/archive${query}`);
      expect(res.status()).toBe(200);
      return Promise.all(files(await res.body()).map(async (file) => ((m) => [m.width, m.height])(await sharp(file).metadata())));
    };
    expect(await sizes("")).toEqual([[width, height], [640, 480]]);
    // The originals: the first as the guest sent it; the older page's only exists as it came.
    expect(await sizes("?files=originals")).toEqual([[640, 480], [640, 480]]);
  });

  test("bulk delete removes photos for good", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    const ids = await joinAndUpload(guest, event.slug, 2);
    const res = await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "delete", ids } });
    expect((await res.json()).changed).toBe(2);
    expect((await host.get(`/api/media/${ids[0]}?v=original`)).status()).toBe(404);
    expect((await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "explode", ids } })).status()).toBe(400);
  });

  test("stats count uploads, guests and views", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await joinAndUpload(await client(baseURL!), event.slug, 2);
    await joinAndUpload(await client(baseURL!), event.slug, 1);
    const stats = await (await host.get(`/api/admin/stats?eventId=${event.id}`)).json();
    expect(stats.totals).toMatchObject({ photos: 3, guests: 2 });
    expect((await host.get(`/api/admin/stats?eventId=00000000-0000-0000-0000-000000000000`)).status()).toBe(404);
  });

  test("duplicating keeps the settings, the look and the logo, and none of the photos", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const source = await createEvent(host, {
      name: "Summer 2026",
      accentColor: "#336699",
      moderation: "pre",
      challenges: ["The pool"],
      wallStyle: { layout: "grid" },
      uploadsCloseAt: Date.now() - 1000,
    });
    const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ffc72c" } }).png().toBuffer();
    await host.post(`/api/admin/events/${source.id}/logo`, { multipart: { logo: { name: "l.png", mimeType: "image/png", buffer: png } } });
    await host.post(`/api/admin/events/${source.id}/photos/import`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: png } } });

    const res = await host.post(`/api/admin/events/${source.id}/duplicate`, { data: { name: "Summer 2027" } });
    expect(res.status()).toBe(201);
    const { event: copy } = await res.json();
    expect(copy).toMatchObject({ name: "Summer 2027", accentColor: "#336699", moderation: "pre", uploadsOpen: true, uploadsCloseAt: null, endedAt: null });
    expect(copy.challenges.map((c: { label: string }) => c.label)).toEqual(["The pool"]);
    expect(copy.wallStyle.layout).toBe("grid");
    expect(copy.slug).not.toBe(source.slug);
    expect(copy.logoVersion).toBeGreaterThan(0);
    expect((await client(baseURL!).then((a) => a.get(`/api/e/${copy.slug}/logo?v=${copy.logoVersion}`))).status()).toBe(200);
    expect((await (await host.get(`/api/admin/events/${copy.id}/photos`)).json()).photos).toHaveLength(0);
  });

  test("hosts import photos at once visible, credited, even with uploads closed", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre", uploadsOpen: false, maxPhotosPerGuest: 1 });
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#808080" } }).jpeg({ quality: 95 }).toBuffer();
    for (let i = 0; i < 2; i++) {
      const res = await host.post(`/api/admin/events/${event.id}/photos/import`, {
        multipart: { photo: { name: `pro-${i}.jpg`, mimeType: "image/jpeg", buffer: big }, credit: "Studio Lumière" },
      });
      expect(res.status()).toBe(201);
      expect((await res.json()).photo).toMatchObject({ status: "visible", guestName: "Studio Lumière", width: 3000 });
    }
    const bad = await host.post(`/api/admin/events/${event.id}/photos/import`, { multipart: { photo: { name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("hello") } } });
    expect(bad.status()).toBe(415);
    expect((await (await host.get(`/api/admin/events/${event.id}/photos?status=visible`)).json()).photos).toHaveLength(2);
    // Guests can't reach it.
    const guest = await client(baseURL!);
    expect((await guest.post(`/api/admin/events/${event.id}/photos/import`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: big } } })).status()).toBe(401);
  });
});

