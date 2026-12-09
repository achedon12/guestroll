import { expect, test, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import { admin, client, createEvent } from "../helpers";

/** A wide, contrasted picture: half shadow, half paper. */
async function picture(width = 1400, height = 900): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 240, g: 235, b: 225 } } })
    .composite([{ input: { create: { width: Math.floor(width / 2), height, channels: 3, background: { r: 15, g: 20, b: 30 } } }, left: 0, top: 0 }])
    .jpeg()
    .toBuffer();
}

const upload = (api: APIRequestContext, eventId: string, kind: string, buffer: Buffer, mimeType = "image/jpeg") =>
  api.post(`/api/admin/events/${eventId}/page-image/${kind}`, { multipart: { image: { name: "picture.jpg", mimeType, buffer } } });

test.describe("custom guest page", () => {
  test("a picture is encoded, then shown only once the hosts turn their page on", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const res = await upload(host, event.id, "image", await picture());
    expect(res.status()).toBe(200);
    const { guestPage } = (await res.json()).event;
    expect(guestPage).toMatchObject({ enabled: false, image: { width: 1400, height: 900, widths: [480, 828, 1200] } });
    const file = `/api/e/${event.slug}/page-image/image.828.avif?v=${guestPage.image.version}`;

    // Off: the hosts preview it, nobody else gets it, not even a guest of the event.
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    expect((await guest.get(file)).status()).toBe(404);
    const preview = await host.get(file);
    expect(preview.status()).toBe(200);
    expect(preview.headers()["content-type"]).toBe("image/avif");
    expect(preview.headers()["cache-control"]).toBe("private, no-store");

    expect((await host.patch(`/api/admin/events/${event.id}`, { data: { guestPage: { ...guestPage, enabled: true } } })).status()).toBe(200);
    const shown = await (await client(baseURL!)).get(file);
    expect(shown.status()).toBe(200);
    expect(shown.headers()["cache-control"]).toBe("private, max-age=31536000, immutable");
    expect(shown.headers()["content-security-policy"]).toContain("sandbox");
    // Only the encoded files, at the widths it has.
    expect((await guest.get(`/api/e/${event.slug}/page-image/image.1920.avif`)).status()).toBe(404);
    expect((await guest.get(`/api/e/${event.slug}/page-image/logo.png`)).status()).toBe(404);
    expect((await guest.get(`/api/e/${event.slug}/page-image/..%2Fguestroll.db`)).status()).toBe(404);
  });

  test("behind a gallery link, the picture waits for the password", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const { event: withImage } = await (await upload(host, event.id, "image", await picture())).json();
    await host.patch(`/api/admin/events/${event.id}`, { data: { guestPage: { enabled: true } } });
    const { share, password } = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: {} })).json();
    const file = `/api/g/${share.token}/page-image/image.480.webp?v=${withImage.guestPage.image.version}`;

    const visitor = await client(baseURL!);
    expect((await visitor.get(file)).status()).toBe(404);
    expect((await visitor.post(`/api/g/${share.token}/unlock`, { data: { password } })).status()).toBe(200);
    const res = await visitor.get(file);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/webp");
    // The gallery's page reads it through its own link, never the event's.
    const html = await (await visitor.get(`/g/${share.token}`)).text();
    expect(html).toContain(`/api/g/${share.token}/page-image/image.480.avif`);
    expect(html).not.toContain(`/e/${event.slug}/page-image`);
  });

  test("only the event's hosts change its page, with real images and texts within limits", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const stranger = await client(baseURL!);
    expect((await upload(stranger, event.id, "image", await picture())).status()).toBe(401);
    expect((await upload(host, event.id, "poster", await picture())).status()).toBe(404);
    expect((await upload(host, event.id, "card", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>"), "image/svg+xml")).status()).toBe(415);
    const tooLong = await host.patch(`/api/admin/events/${event.id}`, { data: { guestPage: { texts: { all: { title: "x".repeat(81) } } } } });
    expect(tooLong.status()).toBe(400);
    expect((await tooLong.json()).details.guestPage).toContain("at most 80");
    // A forged picture in the settings is ignored: pictures come from uploads only.
    const forged = await host.patch(`/api/admin/events/${event.id}`, { data: { guestPage: { enabled: true, card: { version: 1, width: 1, height: 1, widths: [480], tones: { dark: 0, light: 0 } } } } });
    expect((await forged.json()).event.guestPage.card).toBeNull();
  });

  test("the page shows the hosts' texts in the guest's language, and an event left alone keeps its page", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const styled = await createEvent(host, { description: "Standard welcome" });
    await host.patch(`/api/admin/events/${styled.id}`, {
      data: { guestPage: { enabled: true, headingFont: "playfair", texts: { all: { title: "Anna & Tom", welcome: "See https://example.com/plan" }, fr: { title: "Anna et Tom" } } } },
    });
    const english = await (await (await client(baseURL!)).get(`/e/${styled.slug}`)).text();
    expect(english).toContain("Anna &amp; Tom");
    expect(english).toContain('href="https://example.com/plan"');
    expect(english).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(english).toContain("/fonts/page/playfair-latin.v1.woff2");
    expect(english).not.toContain(">Standard welcome<");
    const frenchHtml = await (await (await client(baseURL!)).get(`/e/${styled.slug}`, { headers: { "Accept-Language": "fr-FR,fr;q=0.9" } })).text();
    expect(frenchHtml).toContain("Anna et Tom");
    // The welcome has no French version: the one for every language.
    expect(frenchHtml).toContain('href="https://example.com/plan"');

    const plain = await createEvent(host, { description: "Standard welcome" });
    const html = await (await (await client(baseURL!)).get(`/e/${plain.slug}`)).text();
    expect(html).toContain("Standard welcome");
    expect(html).not.toContain("gp-root");
    expect(html).not.toContain("/fonts/page/");
  });

  test("a duplicated event takes the page and its pictures along", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    await upload(host, event.id, "card", await picture(800, 1100));
    await host.patch(`/api/admin/events/${event.id}`, { data: { guestPage: { enabled: true, preset: "minimal", headingFont: "josefin" } } });
    const res = await host.post(`/api/admin/events/${event.id}/duplicate`, { data: { name: "Next year" } });
    expect(res.status()).toBe(201);
    const copy = (await res.json()).event;
    expect(copy.guestPage).toMatchObject({ enabled: true, preset: "minimal", headingFont: "josefin", card: { width: 800, height: 1100 } });
    const file = await (await client(baseURL!)).get(`/api/e/${copy.slug}/page-image/card.480.webp?v=${copy.guestPage.card.version}`);
    expect(file.status()).toBe(200);
  });
});
