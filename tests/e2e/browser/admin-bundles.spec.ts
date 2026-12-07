import { expect, test, type Page, type Response } from "@playwright/test";
import { signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

// Strings that survive minification and appear only in those libraries: a CSS
// class recharts sets on its root, and an error message of the QR encoder.
const RECHARTS = "recharts-wrapper";
const QRCODE = "Invalid QR Code version";

/** The text of every script the page loads while `visit` runs. */
async function scripts(page: Page, visit: () => Promise<unknown>): Promise<string[]> {
  const bodies: Promise<string>[] = [];
  const onResponse = (res: Response) => {
    if (res.request().resourceType() === "script") bodies.push(res.text().catch(() => ""));
  };
  page.on("response", onResponse);
  await visit();
  await page.waitForLoadState("networkidle");
  page.off("response", onResponse);
  return Promise.all(bodies);
}

test.describe("admin bundles", () => {
  test("the photos and settings tabs load neither the chart library nor the QR encoder", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    for (const tab of ["photos", "settings"]) {
      const loaded = await scripts(page, () => page.goto(`/admin/events/${event.id}?tab=${tab}`));
      expect(loaded.length).toBeGreaterThan(0);
      expect(loaded.some((s) => s.includes(RECHARTS)), `recharts on ?tab=${tab}`).toBe(false);
      expect(loaded.some((s) => s.includes(QRCODE)), `qrcode on ?tab=${tab}`).toBe(false);
    }
  });

  test("the share tab loads the QR encoder; the stats tab of an empty event says so without a chart", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await signInPage(page, baseURL!);
    const share = await scripts(page, () => page.goto(`/admin/events/${event.id}?tab=share`));
    expect(share.some((s) => s.includes(QRCODE))).toBe(true);
    await page.goto(`/admin/events/${event.id}?tab=stats`);
    await expect(page.getByText("No uploads yet.")).toBeVisible();
  });
});
