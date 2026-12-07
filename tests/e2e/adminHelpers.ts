import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN_PASSWORD, photo } from "./helpers";

/** Imports `count` photos as the hosts, `parallel` at a time: parallel imports often share a millisecond. */
export async function importPhotos(host: APIRequestContext, eventId: string, count: number, parallel = 15): Promise<string[]> {
  const ids: string[] = [];
  const one = async (): Promise<void> => {
    const res = await host.post(`/api/admin/events/${eventId}/photos/import`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } });
    // The image queue is bounded: wait and retry, as the import button does.
    if (res.status() === 429) {
      await new Promise((r) => setTimeout(r, 500));
      return one();
    }
    expect(res.status()).toBe(201);
    ids.push((await res.json()).photo.id);
  };
  for (let i = 0; i < count; i += parallel) await Promise.all(Array.from({ length: Math.min(parallel, count - i) }, one));
  return ids;
}

/** Signs the page in through the API: faster than the form, for tests about something else. */
export async function signInPage(page: Page, baseURL: string, cookies: { locale?: string; theme?: string } = {}) {
  const host = new URL(baseURL).hostname;
  const extra = [
    ...(cookies.locale ? [{ name: "gr_locale", value: cookies.locale, domain: host, path: "/" }] : []),
    ...(cookies.theme ? [{ name: "gr_theme", value: cookies.theme, domain: host, path: "/" }] : []),
  ];
  if (extra.length) await page.context().addCookies(extra);
  const res = await page.request.post("/api/admin/login", { data: { password: ADMIN_PASSWORD }, headers: { Origin: baseURL } });
  expect(res.ok()).toBe(true);
}
