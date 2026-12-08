import { expect, test } from "@playwright/test";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import { SMTP_PORT } from "../../../playwright.config";
import { signInPage } from "../adminHelpers";
import { admin, client, createEvent, distinctPhoto, joinAndUpload } from "../helpers";

// The app's SMTP server for this file: what's asserted is what the guest's mailbox gets.
const inbox: ParsedMail[] = [];
let sink: SMTPServer;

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
  await new Promise<void>((resolve) => sink.listen(SMTP_PORT, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise<void>((resolve) => sink.close(resolve)));

test.describe("souvenir album", () => {
  test("a guest leaves an email and hearts a photo; the hosts end the event, edit and publish; the guest opens the album from the email", async ({ page, browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { collectGuestEmails: true, sharedAlbum: "during" });
    await joinAndUpload(await client(baseURL!), event.slug, 4, distinctPhoto);

    // The guest, on a phone: leaves an address (optional, said so) and hearts a photo.
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const guest = await phone.newPage();
    await guest.goto(`/e/${event.slug}`);
    await guest.getByRole("button", { name: "Stay anonymous" }).click();
    await expect(guest.getByText(/^Optional\./)).toBeVisible();
    await guest.getByPlaceholder("you@example.com").fill("album.guest@example.test");
    await guest.getByRole("button", { name: "Send it to me" }).click();
    await expect(guest.getByText("We'll email album.guest@example.test when the album is ready.")).toBeVisible();
    await guest.getByRole("tab", { name: "The whole album" }).click();
    await guest.getByRole("button", { name: /^Love this photo/ }).first().tap();
    await expect(guest.getByRole("button", { name: /^Love this photo/ }).first()).toHaveAttribute("aria-pressed", "true");

    // The hosts end the event: the album is made, and waits for them.
    expect((await host.post(`/api/admin/events/${event.id}/end`)).status()).toBe(200);
    await signInPage(page, baseURL!);
    await page.goto(`/admin/events/${event.id}?tab=souvenir`);
    await expect(page.getByRole("heading", { name: "Souvenir album", level: 2 })).toBeVisible();
    await expect(page.getByText("Not published")).toBeVisible();
    const tiles = page.getByRole("list", { name: "Souvenir album" }).getByRole("listitem");
    await expect(tiles).toHaveCount(4);
    expect(inbox.filter((m) => m.subject?.includes("souvenir album"))).toHaveLength(0);

    // Edit: one out (not the loved one, the newest), one moved first (and pinned), a word for the guests.
    await page.getByRole("button", { name: "Remove photo 1 from the album" }).click();
    await expect(tiles).toHaveCount(3);
    await page.getByRole("button", { name: "Move photo 2 earlier" }).click();
    await expect(page.getByText("Moved to place 1")).toBeVisible();
    // Keyboard users keep their place: at the first slot its "earlier" arrow is off, so the pin.
    await expect(page.getByRole("button", { name: "Pin photo 1" })).toBeFocused();
    await expect(tiles.first().getByLabel("Pinned")).toBeVisible();
    await page.getByLabel("A word for the guests").fill("Thank you for being there!");
    await page.getByRole("button", { name: "Save the album settings" }).click();
    await expect(page.getByText("Album settings saved")).toBeVisible();

    await page.getByRole("button", { name: "Publish", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Publish the souvenir album" });
    await expect(dialog.getByRole("switch", { name: "Email the guest who left their address" })).toBeChecked();
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText("Published: 1 email on its way")).toBeVisible();
    await expect(page.getByText(/^Published /)).toBeVisible();

    // The email arrives, with the link and its password.
    await expect.poll(() => inbox.filter((m) => m.subject?.includes("souvenir album")).length, { timeout: 15_000 }).toBe(1);
    const mail = inbox.find((m) => m.subject?.includes("souvenir album"))!;
    expect([mail.to].flat()[0]?.text).toBe("album.guest@example.test");
    expect(mail.text).toContain("Thank you for being there!");
    const url = mail.text!.match(/https?:\/\/\S+\/g\/[a-z0-9]+/)![0];
    const password = mail.text!.match(/Password: (\S+)/)![1];

    // The guest opens it on the phone.
    await guest.goto(url);
    await guest.getByRole("textbox", { name: "Password" }).fill(password);
    await guest.getByRole("button", { name: "Open the album" }).click();
    await expect(guest.getByRole("heading", { name: "Souvenir album" })).toBeVisible();
    await expect(guest.getByText("Thank you for being there!")).toBeVisible();
    await expect(guest.getByText("3 photos")).toBeVisible();
    await expect(guest.getByRole("img", { name: "1 heart" })).toHaveCount(1);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await guest.getByRole("button", { name: "Slideshow" }).click();
    const show = guest.getByRole("dialog", { name: "Slideshow" });
    await expect(show.getByText("1 of 3")).toBeVisible();
    await show.getByRole("button", { name: "Next photo" }).click();
    await expect(show.getByText("2 of 3")).toBeVisible();
    // Every photo says what it is, caption or not.
    await expect(show.getByRole("img", { name: "Photo 2 of 3" })).toBeVisible();
    // A real modal: Tab and Shift+Tab never reach the page behind.
    const insideDialog = () => guest.evaluate(() => document.activeElement?.closest("dialog[open]") !== null);
    for (const key of ["Tab", "Tab", "Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
      await guest.keyboard.press(key);
      expect(await insideDialog(), key).toBe(true);
    }
    await guest.keyboard.press("Escape");
    await expect(show).toBeHidden();
    await expect(guest.getByRole("button", { name: "Slideshow" })).toBeFocused();

    const [download] = await Promise.all([guest.waitForEvent("download"), guest.getByRole("link", { name: "Download all photos" }).click()]);
    expect(download.suggestedFilename()).toMatch(/souvenir.*\.zip$/);
    await phone.close();

    // The email's "delete my address" link, in a browser without JavaScript:
    // the plain form posts (with the browser's own Origin), the server sends it back to the page, which says it's done.
    const unsubscribe = mail.text!.match(/https?:\/\/\S+\/unsubscribe\/\S+/)![0];
    const noScript = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const reader = await noScript.newPage();
    await reader.goto(unsubscribe);
    const posted = reader.waitForResponse((r) => r.url().includes("/api/unsubscribe/") && r.request().method() === "POST");
    await reader.getByRole("button", { name: "Delete my email address" }).click();
    expect((await posted).status()).toBe(303);
    await expect(reader.getByText("Done: your address is deleted.")).toBeVisible();
    expect(new URL(reader.url()).pathname).toBe(new URL(unsubscribe).pathname);
    expect((await (await host.get(`/api/admin/events/${event.id}/souvenir`)).json()).souvenir.delivery.contacts).toBe(0);
    await noScript.close();
  });
});
