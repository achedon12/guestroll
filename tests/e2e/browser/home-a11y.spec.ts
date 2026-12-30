import { expect, test } from "@playwright/test";
import { expectAccessible } from "../a11y";

// The home page on a computer, where hosts find it; guest-a11y.spec.ts covers it on a phone.
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibility of the home page, ${colorScheme} theme`, () => {
    test.use({ colorScheme, reducedMotion: "reduce" });

    test("has no serious violation", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectAccessible(page, `home page (${colorScheme})`);
    });
  });
}
