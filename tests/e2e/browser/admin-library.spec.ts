import { expect, test } from "@playwright/test";
import { startFakeImmich, type FakeImmich } from "../../fakes/immich";
import { startFakeWebdav, type FakeWebdav } from "../../fakes/webdav";
import { importPhotos, signInPage } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

let immich: FakeImmich;
let webdav: FakeWebdav;

test.beforeAll(async () => {
  immich = await startFakeImmich({ apiKey: "e2e-immich-key-0123456789" });
  webdav = await startFakeWebdav({ password: "e2e-app-password" });
});

test.afterAll(async ({ baseURL }) => {
  // The suite shares one server: leave it without destinations.
  const host = await admin(baseURL!);
  await host.delete("/api/admin/library/immich");
  await host.delete("/api/admin/library/webdav");
  await immich.close();
  await webdav.close();
});

test.describe("photo library sync", () => {
  test("an owner sets up Immich and Nextcloud, turns them on for an event, sends, and sees where it stands", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    await signInPage(page, baseURL!);
    await page.goto("/admin/settings/data#library");
    const section = page.locator("#library");

    // Immich: tested, then saved. The key is never shown again.
    const immichForm = section.getByRole("form", { name: "Immich" });
    await immichForm.getByLabel("Immich address").fill(`${immich.url}/api`);
    await immichForm.getByLabel("API key").fill(immich.apiKey);
    await immichForm.getByRole("button", { name: "Test the connection" }).click();
    await expect(immichForm.getByText("Connected to Immich 3.4.2 as Léa.")).toBeVisible();
    await immichForm.getByRole("button", { name: "Save" }).click();
    await expect(immichForm.getByText("Saved", { exact: true })).toBeVisible();
    await expect(immichForm.getByLabel("Immich address")).toHaveValue(immich.url);
    await expect(immichForm.getByLabel("API key")).toHaveValue("");

    // Nextcloud: a wrong password says so, the right one connects.
    const davForm = section.getByRole("form", { name: "Nextcloud / WebDAV" });
    await davForm.getByLabel("WebDAV address").fill(webdav.url);
    await davForm.getByLabel("Username").fill(webdav.user);
    await davForm.getByLabel("App password").fill("wrong");
    await davForm.getByRole("button", { name: "Test the connection" }).click();
    await expect(davForm.getByText(/The username or the password was refused/)).toBeVisible();
    await davForm.getByLabel("App password").fill(webdav.password);
    await davForm.getByRole("button", { name: "Test the connection" }).click();
    await expect(davForm.getByText("Connected: the folder answers.")).toBeVisible();
    await davForm.getByRole("button", { name: "Save" }).click();
    await expect(davForm.getByText("Saved", { exact: true })).toBeVisible();

    // The API never sends a secret back.
    const host = await admin(baseURL!);
    const saved = await (await host.get("/api/admin/library/immich")).text();
    expect(saved).not.toContain(immich.apiKey);
    expect(saved).not.toContain(webdav.password);

    const event = await createEvent(host, { name: "Julie & Thomas" });
    await importPhotos(host, event.id, 3);
    await page.goto(`/admin/events/${event.id}?tab=share`);
    const card = page.locator("#library");
    await expect(card.getByRole("heading", { name: "Send to your photo library" })).toBeVisible();

    // Immich: on, album named after the event, sent now.
    const toImmich = card.getByRole("form", { name: "Immich" });
    await toImmich.getByRole("switch", { name: "Send to Immich" }).click();
    await expect(toImmich.getByLabel("Album")).toHaveValue("Julie & Thomas");
    await toImmich.getByRole("button", { name: "Save" }).click();
    await expect(toImmich.getByText("Saved", { exact: true })).toBeVisible();
    await toImmich.getByRole("button", { name: "Send now" }).click();
    await expect(toImmich.getByText("3 sent")).toBeVisible({ timeout: 20_000 });
    expect(immich.assets.size).toBe(3);
    expect([...immich.albums.values()].map((a) => [a.albumName, a.assetIds.size])).toEqual([["Julie & Thomas", 3]]);

    // Nextcloud: favorites only, into its own folder.
    const toDav = card.getByRole("form", { name: "Nextcloud / WebDAV" });
    await toDav.getByRole("switch", { name: "Send to Nextcloud / WebDAV" }).click();
    await toDav.getByLabel("Folder").fill("Julie");
    await toDav.getByRole("radio", { name: "Favorites only" }).click();
    await toDav.getByRole("button", { name: "Save" }).click();
    await toDav.getByRole("button", { name: "Send now" }).click();
    await expect(toDav.getByText("Everything is already sent.")).toBeVisible();
    expect(webdav.files.size).toBe(0);

    // The server is away for a new photo: it waits, with the reason, then goes.
    immich.failUploads(500, 1);
    await importPhotos(host, event.id, 1);
    await toImmich.getByRole("button", { name: "Send now" }).click();
    await expect(toImmich.getByText("1 waiting")).toBeVisible({ timeout: 20_000 });
    await expect(toImmich.getByText("Last error: Immich answered HTTP 500: Simulated failure")).toBeVisible();
    await toImmich.getByRole("button", { name: "Send now" }).click();
    await expect(toImmich.getByText("4 sent")).toBeVisible({ timeout: 20_000 });
    await expect(toImmich.getByText(/Last error/)).toBeHidden();
    expect(immich.assets.size).toBe(4);

    const status = (await (await host.get(`/api/admin/events/${event.id}/library`)).json()).targets;
    expect(status).toEqual([
      expect.objectContaining({ destination: "immich", enabled: true, sent: 4, pending: 0, failed: 0 }),
      expect.objectContaining({ destination: "webdav", enabled: true, scope: "favorites", album: "Julie", sent: 0 }),
    ]);
  });
});
