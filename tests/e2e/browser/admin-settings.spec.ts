import { expect, test } from "@playwright/test";
import { signInPage } from "../adminHelpers";

const PAGES = ["/admin/settings/account", "/admin/settings/team", "/admin/settings/notifications", "/admin/settings/data", "/admin/settings/system"];

test.describe("settings pages", () => {
  test("render their data on the server: no API read after loading", async ({ page, baseURL }) => {
    await signInPage(page, baseURL!);
    const reads: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "GET" && new URL(req.url()).pathname.startsWith("/api/admin/")) reads.push(req.url());
    });
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
    }
    expect(reads).toEqual([]);
  });

  test("the backup section is complete without JavaScript", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await signInPage(page, baseURL!);
    await page.goto("/admin/settings/data");
    // In the HTML the server sent (streamed behind the loading skeleton, which a script swaps).
    const html = await page.content();
    expect(html).toMatch(/photos, videos and voice notes, stored on/);
    expect(html).toContain("Automatic backups");
    expect(html).not.toContain("…</p>");
    await context.close();
  });
});
