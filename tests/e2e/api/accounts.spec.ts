import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, admin, client, createEvent, joinAndUpload, signIn, uniqueSuffix } from "../helpers";

async function organizerOf(baseURL: string, eventIds: string[]) {
  const owner = await admin(baseURL);
  const email = `org.${uniqueSuffix(6)}@example.test`;
  const res = await owner.post("/api/admin/accounts", { data: { email, name: "Org", role: "organizer", eventIds } });
  expect(res.status()).toBe(201);
  const { account, password } = await res.json();
  return { owner, account, email, password: password as string, api: await signIn(baseURL, email, password) };
}

test.describe("accounts", () => {
  test("people sign in with their email, in any case; an unknown one gets the same answer as a wrong password", async ({ baseURL }) => {
    const { email, password } = await organizerOf(baseURL!, []);
    const api = await client(baseURL!);
    expect((await api.post("/api/admin/login", { data: { email: ` ${email.toUpperCase()} `, password } })).status()).toBe(200);
    const unknown = await (await client(baseURL!)).post("/api/admin/login", { data: { email: `nobody.${uniqueSuffix()}@example.test`, password } });
    const wrong = await (await client(baseURL!)).post("/api/admin/login", { data: { email, password: "not-the-password" } });
    expect(unknown.status()).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
    // The owner has an email (ADMIN_EMAIL): neither its username nor the password alone sign it in.
    expect((await (await client(baseURL!)).post("/api/admin/login", { data: { email: "admin", password: ADMIN_PASSWORD } })).status()).toBe(401);
    expect((await (await client(baseURL!)).post("/api/admin/login", { data: { password: ADMIN_PASSWORD } })).status()).toBe(401);
  });

  test("an organizer can export only their event's stats as CSV", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const mine = await createEvent(owner, { name: "CSV" });
    const other = await createEvent(owner, { name: "Private" });
    const { api } = await organizerOf(baseURL!, [mine.id]);
    const url = `/api/admin/stats?eventId=${mine.id}`;
    const header = "\ufeffbucket,uploads,views,downloads\r\n";
    expect((await api.get("/api/admin/stats?format=csv")).status()).toBe(400);
    expect((await api.get(`/api/admin/stats?eventId=${other.id}&format=csv`)).status()).toBe(404);
    expect((await (await api.get(`${url}&format=csv`)).body()).toString()).toBe(header);

    await joinAndUpload(await client(baseURL!), mine.slug, 2);
    const { series } = await (await api.get(url)).json();
    expect(series.length).toBeGreaterThan(0);
    const csv = await api.get(`${url}&format=csv`);
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers()["content-disposition"]).toBe(`attachment; filename="guestroll-stats-${mine.slug}.csv"`);
    let expected = header;
    for (const point of series) expected += `"${point.bucket}",${point.uploads},${point.views},${point.downloads}\r\n`;
    expect((await csv.body()).toString()).toBe(expected);
  });

  test("an organizer sees and runs only the events given to them", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const mine = await createEvent(owner, { name: "Mine" });
    const theirs = await createEvent(owner, { name: "Theirs" });
    const [theirPhoto] = await joinAndUpload(await client(baseURL!), theirs.slug, 1);
    await joinAndUpload(await client(baseURL!), mine.slug, 2);
    const { api } = await organizerOf(baseURL!, [mine.id]);

    const { events } = await (await api.get("/api/admin/events")).json();
    expect(events.map((e: { id: string }) => e.id)).toEqual([mine.id]);
    expect((await api.get(`/api/admin/events/${mine.id}`)).status()).toBe(200);
    expect((await api.patch(`/api/admin/events/${mine.id}`, { data: { description: "ok" } })).status()).toBe(200);
    expect((await (await api.get(`/api/admin/events/${mine.id}/photos`)).json()).photos).toHaveLength(2);

    // Someone else's event looks exactly like a missing one.
    for (const path of ["", "/photos", "/qr", "/shares", "/archive"]) {
      expect((await api.get(`/api/admin/events/${theirs.id}${path}`)).status(), path).toBe(404);
    }
    expect((await api.patch(`/api/admin/events/${theirs.id}`, { data: { name: "x" } })).status()).toBe(404);
    expect((await api.get(`/api/media/${theirPhoto}?v=thumb`)).status()).toBe(404);
    expect((await api.get(`/api/admin/stats?eventId=${theirs.id}`)).status()).toBe(404);
    expect((await (await api.get("/api/admin/stats")).json()).totals).toMatchObject({ events: 1, photos: 2 });

    // Owners' business.
    expect((await api.post("/api/admin/events", { data: { name: "New" } })).status()).toBe(403);
    expect((await api.delete(`/api/admin/events/${mine.id}`)).status()).toBe(403);
    expect((await api.get("/api/admin/mail")).status()).toBe(403);
    expect((await api.get("/api/admin/accounts")).status()).toBe(403);
  });

  test("an organizer gets a 404 for every route of someone else's event, downloads included", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const theirs = await createEvent(owner, { name: "Theirs" });
    const mine = await createEvent(owner, { name: "Mine" });
    const { api } = await organizerOf(baseURL!, [mine.id]);
    for (const path of ["/photos?counts=1", "/photos?ids=1", "/messages", "/spots", "/books", "/moments", "/archive?favorites=1", "/messages/archive"]) {
      expect((await api.get(`/api/admin/events/${theirs.id}${path}`)).status(), path).toBe(404);
    }
    // From the page (a download token): no file, and the same "not found" as for a missing event.
    const book = await api.get(`/api/admin/events/${theirs.id}/books/00000000-0000-4000-8000-000000000000?dl=abcdefgh123`);
    expect(book.status()).toBe(204);
    expect(book.headers()["set-cookie"]).toContain("gr_dl_abcdefgh123=not_found");
    for (const [method, path] of [
      ["post", "/rotate"],
      ["post", "/end"],
      ["post", "/duplicate"],
      ["post", "/spots"],
      ["post", "/shares"],
      ["post", "/photos"],
      ["post", "/books"],
      ["put", "/moments"],
    ] as const) {
      expect((await api[method](`/api/admin/events/${theirs.id}${path}`, { data: {} })).status(), `${method} ${path}`).toBe(404);
    }
    // Owner-only routes stay closed, the backup download first.
    expect((await api.get("/api/admin/backup?download=1")).status()).toBe(403);
    expect((await api.get("/api/admin/backup?download=1&dl=abcdefgh123")).headers()["set-cookie"]).toContain("gr_dl_abcdefgh123=forbidden");
    expect((await api.get("/api/admin/webhooks")).status()).toBe(403);
    expect((await api.get("/api/admin/cloud")).status()).toBe(403);
  });

  test("a password reset signs the person out, and deleting an account closes it", async ({ baseURL }) => {
    const { owner, account, api } = await organizerOf(baseURL!, []);
    expect((await api.get("/api/admin/events")).status()).toBe(200);

    const reset = await (await owner.patch(`/api/admin/accounts/${account.id}`, { data: { resetPassword: true } })).json();
    expect(reset.password).toMatch(/^[a-z0-9]{16}$/);
    expect((await api.get("/api/admin/events")).status()).toBe(401);

    const again = await signIn(baseURL!, account.email, reset.password);
    expect((await owner.delete(`/api/admin/accounts/${account.id}`)).status()).toBe(200);
    expect((await again.get("/api/admin/events")).status()).toBe(401);
  });

  test("the instance always keeps an owner, and the ADMIN_PASSWORD account stays as it is", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const { accounts } = await (await owner.get("/api/admin/accounts")).json();
    const self = accounts.find((a: { username: string }) => a.username === "admin");
    expect((await owner.delete(`/api/admin/accounts/${self.id}`)).status()).toBe(400);
    expect((await owner.patch(`/api/admin/accounts/${self.id}`, { data: { role: "organizer" } })).status()).toBe(400);
    expect((await owner.patch(`/api/admin/accounts/${self.id}`, { data: { username: "renamed" } })).status()).toBe(400);
    expect((await owner.patch(`/api/admin/accounts/${self.id}`, { data: { resetPassword: true } })).status()).toBe(400);
  });

  test("an owner's own password only changes with the current one", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const email = `own.${uniqueSuffix(6)}@example.test`;
    const { account, password } = await (await owner.post("/api/admin/accounts", { data: { email, name: "Second", role: "owner" } })).json();
    const second = await signIn(baseURL!, email, password);
    for (const data of [{ resetPassword: true }, { password: "a-brand-new-password" }]) {
      const res = await second.patch(`/api/admin/accounts/${account.id}`, { data });
      expect(res.status()).toBe(400);
      expect((await res.json()).details).toEqual({ password: "self" });
    }
    // The session still works: nothing was changed.
    expect((await second.get("/api/admin/events")).status()).toBe(200);
  });

  test("every account needs an email no other account uses", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const bad = await owner.post("/api/admin/accounts", { data: { role: "boss" } });
    expect((await bad.json()).details).toEqual({ email: "required", role: "invalid" });
    const invalid = await owner.post("/api/admin/accounts", { data: { email: "not-an-email", role: "organizer" } });
    expect((await invalid.json()).details).toEqual({ email: "invalid" });
    // ADMIN_EMAIL is the owner's: taken, whatever the case.
    const taken = await owner.post("/api/admin/accounts", { data: { email: "HOST@example.test", role: "organizer" } });
    expect(taken.status()).toBe(400);
    expect((await taken.json()).details).toEqual({ email: "taken" });
    const set = await owner.post("/api/admin/accounts", { data: { email: `own.${uniqueSuffix()}@example.test`, role: "owner", password: "chosen-password-1" } });
    expect(set.status()).toBe(201);
    expect((await set.json()).password).toBeNull();

    // Editing: can't empty it, can't take another account's.
    const { account } = await organizerOf(baseURL!, []);
    for (const [email, detail] of [[null, "required"], ["", "required"], [ADMIN_EMAIL, "taken"]] as const) {
      const res = await owner.patch(`/api/admin/accounts/${account.id}`, { data: { email } });
      expect(res.status()).toBe(400);
      expect((await res.json()).details).toEqual({ email: detail });
    }
    const moved = await owner.patch(`/api/admin/accounts/${account.id}`, { data: { email: `Moved.${uniqueSuffix()}@Example.test` } });
    expect((await moved.json()).account.email).toMatch(/^moved\.[a-z0-9]+@example\.test$/);
  });

  test("everyone edits their own name; a new sign-in address asks for their password, then waits for its link", async ({ baseURL }) => {
    const { api, password, account } = await organizerOf(baseURL!, []);
    const named = await api.patch("/api/admin/me", { data: { name: "Léa", role: "owner" } });
    expect((await named.json()).account).toMatchObject({ name: "Léa", role: "organizer" });

    const next = `Lea.${uniqueSuffix()}@Example.test`;
    const noPassword = await api.patch("/api/admin/me", { data: { email: next } });
    expect(noPassword.status()).toBe(400);
    expect((await noPassword.json()).details).toEqual({ currentPassword: "required" });
    expect((await api.patch("/api/admin/me", { data: { email: next, currentPassword: "not-my-password" } })).status()).toBe(401);
    expect((await api.patch("/api/admin/me", { data: { email: ADMIN_EMAIL, currentPassword: password } })).status()).toBe(400);
    // Email is set up on this instance: the address waits for the link sent to it.
    const changed = await api.patch("/api/admin/me", { data: { email: next, currentPassword: password } });
    expect(await changed.json()).toMatchObject({ confirming: true, account: { email: account.email, pendingEmail: next.toLowerCase() } });
    expect((await (await client(baseURL!)).post("/api/admin/login", { data: { email: next, password } })).status()).toBe(401);
    // Pending, it blocks no one: an owner can still invite that address.
    const owner = await admin(baseURL!);
    expect((await owner.post("/api/admin/invitations", { data: { email: next, role: "organizer", eventIds: [] } })).status()).toBe(201);
    // An owner can't change their own address from Team, around the password and the link.
    const me = (await (await owner.get("/api/admin/me")).json()).account;
    const self = await owner.patch(`/api/admin/accounts/${me.id}`, { data: { email: `boss.${uniqueSuffix()}@example.test` } });
    expect((await self.json()).details).toEqual({ email: "self" });
    expect((await api.patch("/api/admin/me", { data: { cancelPendingEmail: true } })).ok()).toBe(true);
    expect((await (await api.get("/api/admin/me")).json()).account.pendingEmail).toBeNull();
  });
});
