import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** The WCAG 2.1 A and AA rules: what the guest pages promise. Best practices and AAA are left out. */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** The impacts that fail a test: a screen reader or a low-vision guest is blocked, not merely slowed down. */
const BLOCKING = new Set(["serious", "critical"]);

/**
 * Runs axe on the page as it stands and fails on any serious or critical
 * violation, listed one per line (rule, impact, what it is about, the elements)
 * so the CI log says what to fix without opening the report. The full results
 * are attached to the test.
 *
 * No rule is turned off here. Should one ever need to be, disable it in the
 * call that needs it with `disableRules`, and say why next to it.
 */
export async function expectAccessible(page: Page, name: string, disableRules: string[] = []) {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (disableRules.length) builder = builder.disableRules(disableRules);
  const results = await builder.analyze();
  await test.info().attach(`axe: ${name}`, { body: JSON.stringify(results.violations, null, 2), contentType: "application/json" });
  const blocking = results.violations
    .filter((v) => BLOCKING.has(v.impact ?? ""))
    .map((v) => `${v.id} [${v.impact}] ${v.help}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(blocking, `serious or critical accessibility violations on ${name}`).toEqual([]);
}
