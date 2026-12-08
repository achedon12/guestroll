import { expect, test, type Page } from "@playwright/test";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import { SMTP_PORT } from "../../../playwright.config";
import { messages } from "../../../src/lib/i18n/messages";
import { startServer } from "../adminHelpers";
import { ADMIN_EMAIL, ADMIN_PASSWORD, admin, client, uniqueSuffix } from "../helpers";

const LOCALES = ["en", "fr", "it", "es", "de"] as const;

async function fillSignIn(page: Page, locale: (typeof LOCALES)[number], login: string, password: string) {
  const t = messages[locale].admin;
  await page.getByLabel(t.loginEmail).fill(login);
  await page.getByLabel(t.password, { exact: true }).fill(password);
  await page.getByRole("button", { name: t.signIn, exact: true }).click();
}

test.describe("signing in with an email", () => {
  for (const locale of LOCALES) {
    test(`the form asks for an email address in ${locale}, for password managers too`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "gr_locale", value: locale, domain: new URL(baseURL!).hostname, path: "/" }]);
      const t = messages[locale].admin;
      await page.goto("/admin/login");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByText(t.loginHint)).toBeVisible();
      const email = page.getByLabel(t.loginEmail);
      await expect(email).toHaveAttribute("type", "email");
      await expect(email).toHaveAttribute("autocomplete", "username");
      await expect(email).toHaveAttribute("inputmode", "email");
      await expect(email).toHaveAttribute("name", "email");
      await expect(email).toBeFocused();
      await expect(page.getByLabel(t.password, { exact: true })).toHaveAttribute("autocomplete", "current-password");

      await fillSignIn(page, locale, ADMIN_EMAIL, "not-the-password");
      await expect(page.getByText(t.loginFailed)).toBeVisible();
      // Any case, spaces around: the same address.
      await fillSignIn(page, locale, ` ${ADMIN_EMAIL.toUpperCase()} `, ADMIN_PASSWORD);
      await expect(page).toHaveURL(/\/admin$/);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });
  }

  test("the invitation page shows the address the person will sign in with", async ({ page, baseURL }) => {
    const owner = await admin(baseURL!);
    const email = `ivy.${uniqueSuffix()}@example.test`;
    const { url } = await (await owner.post("/api/admin/invitations", { data: { email, role: "organizer" } })).json();
    await page.goto(new URL(url).pathname);
    const field = page.getByLabel("Email address");
    await expect(field).toHaveValue(email);
    await expect(field).toHaveAttribute("readonly", "");
    await expect(field).toHaveAttribute("autocomplete", "username");
    await expect(page.getByLabel("Username")).toHaveCount(0);
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await page.getByLabel("Password again").fill("a-long-password");
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    // An account with an email: no prompt to add one.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("owners add accounts by email, marked as the sign-in address; one account per address", async ({ page, baseURL }) => {
    await signInWithForm(page, ADMIN_EMAIL);
    await page.goto("/admin/settings/team");
    await expect(page.getByText("Lowercase letters, digits, dots and dashes.")).toHaveCount(0);
    await page.getByRole("button", { name: "Add an account" }).click();
    const email = page.getByLabel("Email (sign-in)");
    await expect(email).toHaveAttribute("type", "email");
    await expect(page.getByText("They sign in with it.", { exact: false })).toBeVisible();
    await expect(page.getByLabel("Username")).toHaveCount(0);

    await email.fill(ADMIN_EMAIL.toUpperCase());
    await page.getByRole("button", { name: "Create the account" }).click();
    await expect(page.getByText("Another account already uses this.")).toBeVisible();

    const fresh = `nora.${uniqueSuffix()}@example.test`;
    await email.fill(fresh);
    await page.getByLabel("Display name").fill("Nora");
    await page.getByRole("button", { name: "Create the account" }).click();
    await expect(page.getByText("Password for Nora, shown only now:")).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Nora" })).toContainText(fresh);
    // The new account signs in with that address.
    const created = await client(baseURL!);
    const password = (await page.locator("[role=status] code").textContent())!;
    expect((await created.post("/api/admin/login", { data: { email: fresh, password } })).status()).toBe(200);
  });
});

async function signInWithForm(page: Page, login: string, password = ADMIN_PASSWORD) {
  await page.goto("/admin/login");
  await fillSignIn(page, "en", login, password);
  await expect(page).toHaveURL(/\/admin$/);
}

/**
 * An install upgraded from username sign-in: its owner has no email (no
 * ADMIN_EMAIL either), and email isn't set up: an owner sets its own address
 * at once, after its password.
 */
test.describe("an account without an email yet", () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  test.beforeAll(async () => {
    server = await startServer(4, { ADMIN_EMAIL: "" });
  });
  test.afterAll(() => server?.stop());

  test("signs in with its username, is asked for an email (skippable), then signs in with it", async ({ page }) => {
    await page.goto(`${server.url}/admin/login`);
    await fillSignIn(page, "en", "admin", ADMIN_PASSWORD);
    const dialog = page.getByRole("dialog", { name: "Add your email address" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("keep signing in with your username, admin");

    // Later: gone for this visit, a line under the navigation stays.
    await dialog.getByRole("button", { name: "Later" }).click();
    await expect(dialog).toBeHidden();
    const banner = page.getByText("Your account has no email address yet");
    await expect(banner).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The accounts list says how it signs in.
    await page.goto(`${server.url}/admin/settings/team`);
    await expect(page.getByText("no email yet, signs in as admin")).toBeVisible();

    // Back from the banner; the current password is asked.
    await page.getByRole("button", { name: "Add it" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Email address").fill("Owner@Example.test");
    await dialog.getByRole("button", { name: "Save the address" }).click();
    await dialog.getByLabel("Current password").fill("not-the-password");
    await dialog.getByRole("button", { name: "Save the address" }).click();
    await expect(dialog.getByText("Wrong password.")).toBeVisible();
    await dialog.getByLabel("Current password").fill(ADMIN_PASSWORD);
    await dialog.getByRole("button", { name: "Save the address" }).click();
    await expect(dialog).toBeHidden();
    await expect(banner).toBeHidden();

    // From now on, the address, and only it.
    const api = await client(server.url);
    expect((await api.post("/api/admin/login", { data: { email: "admin", password: ADMIN_PASSWORD } })).status()).toBe(401);
    expect((await api.post("/api/admin/login", { data: { email: "owner@example.test", password: ADMIN_PASSWORD } })).status()).toBe(200);
    await page.goto(`${server.url}/admin/settings/account`);
    await expect(page.getByText("You sign in with owner@example.test.")).toBeVisible();
  });
});

/** The same account with email set up: the address counts only once the link sent to it is opened. */
test.describe("a new sign-in address with email set up", () => {
  const inbox: ParsedMail[] = [];
  let sink: SMTPServer;
  let server: Awaited<ReturnType<typeof startServer>>;
  test.beforeAll(async () => {
    sink = new SMTPServer({
      authOptional: true,
      disabledCommands: ["STARTTLS", "AUTH"],
      onData(stream, _session, done) {
        simpleParser(stream).then((mail) => {
          inbox.push(mail);
          done();
        }, done);
      },
    });
    await new Promise<void>((resolve) => sink.listen(SMTP_PORT + 1, "127.0.0.1", resolve));
    server = await startServer(3, { ADMIN_EMAIL: "", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(SMTP_PORT + 1), SMTP_FROM: "Guestroll <photos@example.test>", SMTP_ALLOW_PLAIN: "true" });
  });
  test.afterAll(async () => {
    server?.stop();
    await new Promise<void>((resolve) => (sink ? sink.close(resolve) : resolve()));
  });

  async function mailTo(to: string): Promise<ParsedMail> {
    await expect.poll(() => inbox.some((m) => [m.to].flat().some((a) => a?.text.includes(to))), { timeout: 15_000 }).toBe(true);
    return inbox.find((m) => [m.to].flat().some((a) => a?.text.includes(to)))!;
  }

  test("is confirmed by the link sent to it, from a page with a button; until then it signs nothing in", async ({ page }) => {
    await page.goto(`${server.url}/admin/login`);
    await fillSignIn(page, "en", "admin", ADMIN_PASSWORD);
    const dialog = page.getByRole("dialog", { name: "Add your email address" });
    await dialog.getByLabel("Email address").fill("Owner@Example.test");
    await dialog.getByLabel("Current password").fill(ADMIN_PASSWORD);
    await dialog.getByRole("button", { name: "Send the link" }).click();
    await expect(dialog.getByRole("status")).toContainText("open the link sent to owner@example.test");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.getByText("Confirm your new address: open the link sent to owner@example.test.")).toBeVisible();

    // Pending: not a way in yet, the username still is.
    const api = await client(server.url);
    expect((await api.post("/api/admin/login", { data: { email: "owner@example.test", password: ADMIN_PASSWORD } })).status()).toBe(401);

    const mail = await mailTo("owner@example.test");
    expect(mail.subject).toBe("Confirm your sign-in address for Guestroll");
    const link = /https?:\/\/[^\s"]+\/admin\/confirm-email\/[a-z0-9]{32}/.exec(mail.text ?? "")![0];
    const confirmPage = await page.context().newPage();
    // Opening the link alone (as a mail scanner would) changes nothing.
    await confirmPage.goto(link.replace(/^https?:\/\/[^/]+/, server.url));
    await expect(confirmPage.getByText("Your account will sign in with owner@example.test from now on.")).toBeVisible();
    expect((await api.post("/api/admin/login", { data: { email: "owner@example.test", password: ADMIN_PASSWORD } })).status()).toBe(401);
    await confirmPage.getByRole("button", { name: "Confirm this address" }).click();
    await expect(confirmPage.getByRole("status")).toHaveText("Done: you now sign in with owner@example.test.");

    expect((await api.post("/api/admin/login", { data: { email: "owner@example.test", password: ADMIN_PASSWORD } })).status()).toBe(200);
    expect((await api.post("/api/admin/login", { data: { email: "admin", password: ADMIN_PASSWORD } })).status()).toBe(401);
    // Used once.
    await confirmPage.reload();
    await expect(confirmPage.getByText("This link has expired, was already used")).toBeVisible();

    // A later change tells the current address, and waits for the new one.
    await page.goto(`${server.url}/admin/settings/account`);
    await page.getByLabel("Email (sign-in)").fill("next@example.test");
    await page.getByLabel("Current password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Waiting for confirmation: next@example.test.")).toBeVisible();
    expect((await mailTo("next@example.test")).subject).toBe("Confirm your sign-in address for Guestroll");
    await expect.poll(() => inbox.filter((m) => [m.to].flat().some((a) => a?.text.includes("owner@example.test"))).length).toBe(2);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Waiting for confirmation")).toBeHidden();
  });
});
