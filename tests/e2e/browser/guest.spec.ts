import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import sharp from "sharp";
import { admin, client, createEvent, distinctPhoto, joinAndUpload, photo } from "../helpers";

test.describe("guest page on a phone", () => {
  test("name, shutter, and the print comes out", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { name: "Julie & Thomas", captureMode: "camera" });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("heading", { level: 1, name: "Julie & Thomas" })).toBeVisible();

    await page.getByPlaceholder("Your first name").fill("Léa");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Signed as Léa")).toBeVisible();
    await expect(page.getByText("Your photos will appear here.")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });

    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByRole("list").last().getByRole("listitem")).toHaveCount(1);

    await page.reload();
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByText("Your photos will appear here.")).toHaveCount(0);
  });

  test("another guest sees none of those photos", async ({ browser, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const first = await browser.newContext();
    const firstPage = await first.newPage();
    await firstPage.goto(`/e/${event.slug}`);
    await firstPage.getByRole("button", { name: "Stay anonymous" }).click();
    const chooser = firstPage.waitForEvent("filechooser");
    await firstPage.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(firstPage.getByText("01", { exact: true })).toBeVisible();

    const second = await browser.newContext();
    const secondPage = await second.newPage();
    await secondPage.goto(`/e/${event.slug}`);
    await secondPage.getByRole("button", { name: "Stay anonymous" }).click();
    await expect(secondPage.getByText("Your photos will appear here.")).toBeVisible();
    await expect(secondPage.getByText("00", { exact: true })).toBeVisible();
  });

  test("an access code guards the album", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { accessCode: "garden-party" });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("heading", { name: "This album is private" })).toBeVisible();
    await page.getByLabel("Access code").fill("nope-nope");
    await page.getByRole("button", { name: "Enter" }).click();
    await expect(page.getByText("That code isn't right.")).toBeVisible();
    await page.getByLabel("Access code").fill("garden-party");
    await page.getByRole("button", { name: "Enter" }).click();
    await expect(page.getByRole("heading", { name: "What's your name?" })).toBeVisible();
  });

  test("the album language applies, and each guest can switch", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { defaultLocale: "it" });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("heading", { name: "Come ti chiami?" })).toBeVisible();
    await page.getByRole("button", { name: /Italiano/ }).click();
    // Each language under its own name, with the current language's name for it.
    await expect(page.getByRole("option", { name: /Français/ })).toContainText("francese");
    await page.getByRole("option", { name: /Français/ }).click();
    await expect(page.getByRole("heading", { name: "Comment tu t'appelles ?" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Comment tu t'appelles ?" })).toBeVisible();
  });

  test("the language list works from the keyboard", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { defaultLocale: "en" });
    await page.goto(`/e/${event.slug}`);
    const picker = page.getByRole("button", { name: /English/ });
    await picker.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(picker).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("e");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "¿Cómo te llamas?" })).toBeVisible();
  });

  test("the theme switch applies at once and sticks", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!));
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("radio", { name: "System" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  });

  test("the page fits a small phone without sideways scrolling", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { name: "A very long event name that should wrap nicely", captureMode: "both" });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe("gallery link on a phone", () => {
  test("asks for the password, then shows the album", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: "Linked album" });
    await joinAndUpload(await client(baseURL!), event.slug, 2);
    const { share, password } = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: {} })).json();

    await page.goto(`/g/${share.token}`);
    await page.getByLabel("Password", { exact: true }).fill("wrong-password");
    await page.getByRole("button", { name: "Open the album" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Open the album" }).click();
    await expect(page.getByText("2 photos")).toBeVisible();
    await expect(page.getByRole("link", { name: "Download all photos" })).toBeVisible();
  });

  test("the grid matches the last challenge picked, even when an earlier answer comes late", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { challenges: ["The cake", "The dance floor"] });
    const [cake] = (await (await host.get(`/api/admin/events/${event.id}`)).json()).event.challenges;
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const res = await guest.post(`/api/e/${event.slug}/photos`, {
      multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() }, challenge: cake.id },
    });
    expect(res.status()).toBe(201);
    const { share, password } = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: {} })).json();

    await page.goto(`/g/${share.token}`);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Open the album" }).click();
    const row = page.getByRole("radiogroup", { name: "Photos by challenge" });
    await expect(row.getByRole("radio")).toHaveCount(3);

    // "The cake" (one photo) answers late; "The dance floor" (none) is picked right after it.
    let lateDone!: () => void;
    const late = new Promise<void>((resolve) => (lateDone = resolve));
    await page.route(`**/api/g/${share.token}/photos?challenge=${cake.id}*`, async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue().catch(() => {});
      lateDone();
    });
    await row.getByRole("radio", { name: "All photos" }).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(row.getByRole("radio", { name: "The dance floor" })).toHaveAttribute("aria-checked", "true");
    await late;
    await page.waitForTimeout(300);
    await expect(page.getByText("No photos in this album yet.")).toBeVisible();
  });
});

test.describe("challenges on a phone", () => {
  test("a guest picks a challenge, shoots, and it's ticked", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { askGuestName: false, challenges: ["The dance floor", "The cake"] });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByText("0 of 2 done")).toBeVisible();
    await page.getByRole("radio", { name: "The cake" }).click();
    await expect(page.getByText("Challenge: The cake")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("1 of 2 done")).toBeVisible();

    const { photos } = await (await host.get(`/api/admin/events/${event.id}/photos`)).json();
    const cake = (await (await host.get(`/api/admin/events/${event.id}`)).json()).event.challenges[1];
    expect(photos[0].challengeId).toBe(cake.id);
  });

  test("no challenge is cut off, even long ones on a narrow phone", async ({ page, baseURL }) => {
    // The longest label an admin can save (60 characters), and one unbreakable word.
    const long = "A group photo with all the family in front of the big cake!!";
    const word = "Supercalifragilisticexpialidociousanticonstitutionally";
    const challenges = ["The dance floor", "The couple with a stranger", "The cake", long, word, "A fit of laughter", "The best outfit"];
    const event = await createEvent(await admin(baseURL!), { askGuestName: false, challenges });

    for (const width of [320, 412]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/e/${event.slug}`);
      const group = page.getByRole("radiogroup", { name: "Challenges" });
      await expect(group.getByRole("radio")).toHaveCount(challenges.length + 1);

      // Each chip, with its ring and a 4 px focus outline, fits the row's height, can be shown whole, and shows its whole label.
      const layout = await group.evaluate((row) => {
        const g = row.getBoundingClientRect();
        const style = getComputedStyle(row);
        const inner = g.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
          scrollable: style.overflowX === "auto" && row.scrollWidth > row.clientWidth,
          chips: [...row.querySelectorAll<HTMLElement>('[role="radio"]')].map((chip) => {
            const r = chip.getBoundingClientRect();
            const label = chip.querySelector("span") ?? chip;
            return {
              name: chip.textContent,
              fitsHeight: r.top - 4 >= g.top && r.bottom + 4 <= g.bottom,
              fitsWidth: r.width <= inner,
              labelClipped: label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1,
            };
          }),
        };
      });
      expect(layout.pageOverflow).toBeLessThanOrEqual(0);
      expect(layout.scrollable).toBe(true);
      for (const chip of layout.chips) expect(chip, chip.name ?? "").toMatchObject({ fitsHeight: true, fitsWidth: true, labelClipped: false });

      // One Tab stop, on the picked chip; arrows move and pick; the focused chip is whole, clear of the faded edges.
      const inView = () =>
        page.evaluate(() => {
          const chip = document.activeElement!;
          const row = chip.closest('[role="radiogroup"]')!;
          const r = chip.getBoundingClientRect();
          const g = row.getBoundingClientRect();
          // 4 px of focus outline, 16 px of fade, 1 px for sub-pixel scroll positions.
          return r.left - 4 >= g.left + 15 && r.right + 4 <= g.right - 15;
        });
      await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
      await expect(group.getByRole("radio", { checked: true })).toHaveAttribute("tabindex", "0");
      await group.getByRole("radio", { name: "Free photo" }).focus();
      for (const name of challenges) {
        await page.keyboard.press("ArrowRight");
        const chip = group.getByRole("radio", { name, exact: true });
        await expect(chip).toBeFocused();
        await expect(chip).toHaveAttribute("aria-checked", "true");
        expect(await inView(), `${name} in view`).toBe(true);
      }
      await page.keyboard.press("Home");
      await expect(group.getByRole("radio", { name: "Free photo" })).toBeFocused();
      expect(await inView()).toBe(true);
      await page.keyboard.press("End");
      await expect(group.getByRole("radio", { name: "The best outfit" })).toHaveAttribute("aria-checked", "true");
      expect(await inView()).toBe(true);
      await page.keyboard.press("Tab");
      await expect(group.getByRole("radio", { name: "The best outfit" })).not.toBeFocused();

      // The long one, once picked, reads in full on the camera, above the shutter rather than under it.
      await group.getByRole("radio", { name: long }).click();
      await expect(group.getByRole("radio", { name: long })).toHaveAttribute("aria-checked", "true");
      const picked = page.getByText(`Challenge: ${long}`);
      await expect(picked).toBeVisible();
      // The text's own lines, not the paragraph's box (its bottom padding may sit under the shutter).
      const textBottom = await picked.evaluate((p) => {
        const range = document.createRange();
        range.selectNodeContents(p);
        return range.getBoundingClientRect().bottom;
      });
      const shutter = (await page.getByRole("button", { name: "Take a photo" }).boundingBox())!;
      expect(textBottom, "label ends above the shutter").toBeLessThanOrEqual(shutter.y);
    }
  });
});

test.describe("guestbook on a phone", () => {
  test("a guest leaves a message, sees it, and can take it back", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { askGuestName: false, guestbookEnabled: true });
    await page.goto(`/e/${event.slug}`);
    await page.getByPlaceholder("Write something for the hosts…").fill("What a night!");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Sent. Thank you!")).toBeVisible();
    await expect(page.getByText("What a night!")).toBeVisible();
    await expect(page.getByRole("button", { name: "Record a voice note" })).toBeVisible();

    const { messages } = await (await host.get(`/api/admin/events/${event.id}/messages`)).json();
    expect(messages.map((m: { text: string }) => m.text)).toEqual(["What a night!"]);

    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("What a night!")).toHaveCount(0);
  });
});

test.describe("filters and frames on a phone", () => {
  test("the photo is filtered on the phone and framed by the server", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: "Framed", askGuestName: false, frame: "print", captureFilters: true });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("radio", { name: "Black & white" }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    const red = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 220, g: 30, b: 30 } } }).jpeg().toBuffer();
    await (await chooser).setFiles({ name: "red.jpg", mimeType: "image/jpeg", buffer: red });
    await expect(page.getByText("01", { exact: true })).toBeVisible();

    const { photos } = await (await host.get(`/api/admin/events/${event.id}/photos`)).json();
    const stored = await host.get(`/api/media/${photos[0].id}?v=original`);
    const image = sharp(await stored.body());
    const meta = await image.metadata();
    // 800×600 plus the print border: wider, and taller still at the bottom.
    expect(meta.width).toBeGreaterThan(800);
    expect(meta.height! - 600).toBeGreaterThan(meta.width! - 800);
    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    const [r, g, b] = at(Math.round(info.width / 2), Math.round(info.height * 0.4));
    expect(Math.abs(r - g) + Math.abs(g - b)).toBeLessThan(12);
    expect(at(2, 2).every((v) => v > 240)).toBe(true);
    // The page sent the photo filtered but without its frame: the ZIP of originals has it as sent.
    const zip = await (await host.get(`/api/admin/events/${event.id}/archive?files=originals`)).body();
    // One file, stored: it starts after the local header, its name and its extra field.
    const sentFile = await sharp(zip.subarray(30 + zip.readUInt16LE(26) + zip.readUInt16LE(28))).raw().toBuffer({ resolveWithObject: true });
    expect([sentFile.info.width, sentFile.info.height]).toEqual([800, 600]);
    const [sr, sg, sb] = sentFile.data.subarray(0, 3);
    expect(Math.abs(sr - sg) + Math.abs(sg - sb)).toBeLessThan(12);
  });
});

test.describe("content security policy", () => {
  test("pages carry a nonce-based CSP and nothing on them breaks it", async ({ page, baseURL }) => {
    const violations: string[] = [];
    page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && violations.push(m.text()));
    const host = await admin(baseURL!);
    const event = await createEvent(host, { askGuestName: false, guestbookEnabled: true, captureFilters: true, frame: "print" });

    const res = await page.goto(`/e/${event.slug}`);
    const csp = res!.headers()["content-security-policy"];
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");

    // A photo through the whole pipeline: filter, frame, compression, upload.
    await page.getByRole("radio", { name: "Vintage" }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    expect(violations).toEqual([]);
  });
});

test.describe("deleting a photo on a phone", () => {
  test("from the photo itself, with a confirmation", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();

    await page.getByRole("list").last().getByRole("button").first().click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete for good?" }).click();
    await expect(page.getByText("Your photos will appear here.")).toBeVisible();
    await expect(page.getByText("00", { exact: true })).toBeVisible();
  });

  test("not offered once the hosts keep every photo, and refused when they lock it with the page open", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { askGuestName: false, guestDeletion: false });
    await page.goto(`/e/${event.slug}`);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByText("The hosts keep the photos sent: ask them if one should go.")).toBeVisible();
    await page.getByRole("list").last().getByRole("button").first().click();
    await expect(page.getByRole("link", { name: "Download" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);

    // Allowed when the page loaded, locked meanwhile: the server says no, the button goes.
    await host.patch(`/api/admin/events/${event.id}`, { data: { guestDeletion: true } });
    await page.reload();
    await page.getByRole("list").last().getByRole("button").first().click();
    await host.patch(`/api/admin/events/${event.id}`, { data: { guestDeletion: false } });
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete for good?" }).click();
    await expect(page.getByText("The hosts keep every photo sent: ask them if one should go.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByText("01", { exact: true })).toBeVisible();
  });
});

test.describe("the photo viewer", () => {
  test("from the keyboard: focus goes in, stays in, and comes back to the thumbnail", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { sharedAlbum: "during" });
    const lea = await client(baseURL!);
    await lea.post(`/api/e/${event.slug}/join`);
    await lea.post(`/api/e/${event.slug}/guest`, { data: { name: "Léa" } });
    await joinAndUpload(lea, event.slug, 3, distinctPhoto);

    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();
    await page.getByRole("tab", { name: "The whole album" }).click();
    const thumbs = page.getByRole("button", { name: "Léa", exact: true });
    await expect(thumbs).toHaveCount(3);

    // Opened with Enter: named after the photo, focus on its close button.
    const opener = thumbs.nth(1);
    await opener.focus();
    await page.keyboard.press("Enter");
    const viewer = page.getByRole("dialog");
    await expect(viewer).toHaveAccessibleName("Photo 2 of 3, by Léa");
    await expect(viewer.getByRole("button", { name: "Close" })).toBeFocused();

    // Each new photo renames the viewer and is said in its live region.
    await page.keyboard.press("ArrowRight");
    await expect(viewer).toHaveAccessibleName("Photo 3 of 3, by Léa");
    await expect(viewer.locator("[aria-live=polite]")).toContainText("Photo 3 of 3, by Léa");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(viewer).toHaveAccessibleName("Photo 1 of 3, by Léa");

    // A real modal: Tab and Shift+Tab never reach the page behind.
    const insideViewer = () => page.evaluate(() => document.activeElement?.closest("dialog[open]") !== null);
    for (const key of ["Tab", "Tab", "Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      expect(await insideViewer(), key).toBe(true);
    }

    // Escape closes it: focus back on the thumbnail that opened it, wherever the guest browsed to.
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(opener).toBeFocused();

    // The close button does the same.
    await thumbs.first().click();
    await expect(viewer).toHaveAccessibleName("Photo 1 of 3, by Léa");
    await viewer.getByRole("button", { name: "Close" }).click();
    await expect(viewer).toBeHidden();
    await expect(thumbs.first()).toBeFocused();
  });
});

test.describe("a photo left unsent", () => {
  test("is sent on the next visit", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { captureMode: "camera" });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();

    // The upload never gets through, like a phone locked mid-send: the page goes away with it.
    // Refused rather than left hanging: a hanging request is let through to the server when
    // the page goes away, and the next visit then sends the photo a second time.
    let offline = true;
    await page.route(`**/api/e/${event.slug}/photos*`, (route) =>
      offline && route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue(),
    );
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText(/Uploading 1/)).toBeVisible();

    await page.reload();
    // Back online for the next visit (an attempt refused before this is tried again).
    offline = false;
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByText("Your photos will appear here.")).toHaveCount(0);
    // Sent once, not once per visit.
    await page.reload();
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    expect(await albumSize(host, event.id)).toBe(1);
  });

  test("stored by the server but its answer lost: the resend doesn't make a second copy", async ({ page, baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { captureMode: "camera" });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();

    // The phone locks right after sending: the server stores the photo, the answer never arrives.
    let answerLost = true;
    const keys: string[] = [];
    await page.route(`**/api/e/${event.slug}/photos*`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push((await route.request().headerValue("idempotency-key")) ?? "");
      if (!answerLost) return route.continue();
      await route.fetch();
      await route.abort("internetdisconnected");
    });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect.poll(() => albumSize(host, event.id)).toBe(1);

    answerLost = false;
    const resent = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(`/api/e/${event.slug}/photos`));
    await page.reload();
    // Told it already has it, with the photo it stored the first time.
    expect((await resent).status()).toBe(200);
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    expect(await albumSize(host, event.id)).toBe(1);
    // Every attempt carried the same key.
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

/** Every photo of the event, whatever its status: what the hosts' album counts. */
async function albumSize(host: APIRequestContext, eventId: string): Promise<number> {
  return (await (await host.get(`/api/admin/events/${eventId}/photos?counts=1`)).json()).counts.all;
}

test.describe("videos", () => {
  test("a guest films, and the album plays it", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera", allowVideos: true });
    await page.goto(`/e/${event.slug}`);
    await page.getByRole("button", { name: "Stay anonymous" }).click();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Record a video" }).click();
    const fileChooser = await chooser;
    expect(await fileChooser.element().getAttribute("accept")).toBe("video/*");
    await fileChooser.setFiles({ name: "clip.webm", mimeType: "video/webm", buffer: fs.readFileSync(path.join(__dirname, "../../fixtures/clip.webm")) });

    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Video").first()).toBeVisible();
    await page.getByRole("list").last().getByRole("button").first().click();
    await expect(page.locator("video")).toHaveAttribute("src", /v=play/);
  });

  // Chrome for Android ignores `capture` and shows its photo picker, with no camera, as soon as one
  // input accepts both images and videos (issue #19). Each camera button must take one kind only.
  const inputOf = async (page: Page, button: string) => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: button, exact: true }).click();
    const input = (await chooser).element();
    return { accept: await input.getAttribute("accept"), capture: await input.getAttribute("capture"), multiple: await input.evaluate((el) => (el as HTMLInputElement).multiple) };
  };
  const camera = (accept: string) => ({ accept, capture: "environment", multiple: false });
  const library = (accept: string) => ({ accept, capture: null, multiple: true });

  for (const { mode, videos, buttons, absent } of [
    { mode: "camera", videos: false, buttons: { "Take a photo": camera("image/*") }, absent: ["Record a video"] },
    { mode: "camera", videos: true, buttons: { "Take a photo": camera("image/*"), "Record a video": camera("video/*") }, absent: [] },
    { mode: "both", videos: false, buttons: { "Take a photo": camera("image/*"), "Choose from library": library("image/*") }, absent: ["Record a video"] },
    {
      mode: "both",
      videos: true,
      buttons: { "Take a photo": camera("image/*"), "Record a video": camera("video/*"), "Choose photos or videos": library("image/*,video/*") },
      absent: [],
    },
    { mode: "picker", videos: false, buttons: { "Choose from library": library("image/*") }, absent: ["Take a photo", "Record a video"] },
    { mode: "picker", videos: true, buttons: { "Choose photos or videos": library("image/*,video/*") }, absent: ["Take a photo", "Record a video"] },
  ]) {
    test(`${mode} mode, videos ${videos ? "on" : "off"}: each button opens the right input`, async ({ page, baseURL }) => {
      const event = await createEvent(await admin(baseURL!), { captureMode: mode, allowVideos: videos, askGuestName: false });
      await page.goto(`/e/${event.slug}`);
      for (const [button, expected] of Object.entries(buttons)) expect(await inputOf(page, button)).toEqual(expected);
      for (const button of absent) await expect(page.getByRole("button", { name: button, exact: true })).toHaveCount(0);
      // No input that asks for the camera mixes photos and videos.
      const camerasAccept = await page.locator("input[type=file][capture]").evaluateAll((els) => els.map((el) => el.getAttribute("accept")));
      expect(camerasAccept.every((accept) => accept === "image/*" || accept === "video/*")).toBe(true);
    });
  }

  test("a clip over the length limit is refused on the phone, from the video button", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera", allowVideos: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Record a video" }).click();
    // 2 s, over the 1 s MAX_VIDEO_SECONDS of the test server.
    await (await chooser).setFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: fs.readFileSync(path.join(__dirname, "../../fixtures/clip.mp4")) });
    await expect(page.getByText("This video is too long.")).toBeVisible();
    await expect(page.getByText("00", { exact: true })).toBeVisible();
  });

  test("a video picked through the photo button still goes through the video checks", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera", allowVideos: false, askGuestName: false });
    await page.goto(`/e/${event.slug}`);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "clip.webm", mimeType: "video/webm", buffer: fs.readFileSync(path.join(__dirname, "../../fixtures/clip.webm")) });
    await expect(page.getByText("This event takes photos only.")).toBeVisible();
    await expect(page.getByText("00", { exact: true })).toBeVisible();
  });

  // The button only picks which camera opens: what is sent depends on the file. A phone that hands a
  // clip back to the photo input (or a photo to the video one) still gets it sent, checked as what it is.
  test("on an event that takes videos, each button sends whatever file comes back", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { captureMode: "camera", allowVideos: true, askGuestName: false });
    await page.goto(`/e/${event.slug}`);

    let chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).click();
    await (await chooser).setFiles({ name: "clip.webm", mimeType: "video/webm", buffer: fs.readFileSync(path.join(__dirname, "../../fixtures/clip.webm")) });
    await expect(page.getByText("01", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Video").first()).toBeVisible();

    chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Record a video" }).click();
    await (await chooser).setFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() });
    await expect(page.getByText("02", { exact: true })).toBeVisible();
    // Still one video: the photo went as a photo.
    await page.reload();
    await expect(page.getByText("02", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Video")).toHaveCount(1);
  });

  test("the camera with its video button fits a small phone without sideways scrolling", async ({ page, baseURL }) => {
    const event = await createEvent(await admin(baseURL!), { name: "A very long event name that should wrap nicely", captureMode: "both", allowVideos: true, askGuestName: false });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/e/${event.slug}`);
    await expect(page.getByRole("button", { name: "Record a video" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Choose photos or videos" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
