import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, admin, client, createEvent, signIn, uniqueSuffix } from "../helpers";

test.describe("invitations", () => {
  test("the invited organizer picks a password, signs in with the invited email, gets their events, and the link works once", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const theirs = await createEvent(owner);
    const other = await createEvent(owner);
    const email = `lea.${uniqueSuffix(6)}@example.test`;
    const created = await owner.post("/api/admin/invitations", { data: { email, role: "organizer", eventIds: [theirs.id] } });
    expect(created.status()).toBe(201);
    const { url, invitation } = await created.json();
    const token = url.split("/admin/invite/")[1];
    expect((await (await owner.get("/api/admin/invitations")).json()).invitations.map((i: { id: string }) => i.id)).toContain(invitation.id);

    const lea = await client(baseURL!);
    expect(await (await lea.get(`/admin/invite/${token}`)).text()).toContain(email);
    // A refused password doesn't spend the invitation.
    expect((await lea.post(`/api/admin/invite/${token}`, { data: { name: "Léa", password: "short" } })).status()).toBe(400);
    expect((await lea.post(`/api/admin/invite/${token}`, { data: { name: "Léa", password: "a-long-password" } })).status()).toBe(201);
    expect((await (await lea.get("/api/admin/me")).json()).account).toMatchObject({ email, name: "Léa", role: "organizer" });

    // Signed in, with their event only.
    const events = (await (await lea.get("/api/admin/events")).json()).events.map((e: { id: string }) => e.id);
    expect(events).toEqual([theirs.id]);
    expect(events).not.toContain(other.id);
    // And signs in again with the invited address.
    await signIn(baseURL!, email.toUpperCase(), "a-long-password");

    // Spent: the link answers like an unknown one.
    const again = await client(baseURL!);
    expect((await again.post(`/api/admin/invite/${token}`, { data: { password: "a-long-password" } })).status()).toBe(404);
    expect(await (await again.get(`/admin/invite/${token}`)).text()).toContain("expired, was already used or was revoked");
  });

  test("an address an account signs in with can't be invited, nor accepted once taken", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const taken = await owner.post("/api/admin/invitations", { data: { email: ADMIN_EMAIL.toUpperCase(), role: "owner" } });
    expect(taken.status()).toBe(400);
    expect((await taken.json()).details).toEqual({ email: "taken" });

    // Taken between the invitation and its acceptance: refused, the link kept.
    const email = `sam.${uniqueSuffix(6)}@example.test`;
    const { url } = await (await owner.post("/api/admin/invitations", { data: { email, role: "organizer" } })).json();
    expect((await owner.post("/api/admin/accounts", { data: { email, role: "organizer" } })).status()).toBe(201);
    const sam = await client(baseURL!);
    const res = await sam.post(`/api/admin/invite/${url.split("/admin/invite/")[1]}`, { data: { password: "a-long-password" } });
    expect(res.status()).toBe(400);
    expect((await res.json()).details).toEqual({ email: "taken" });
  });

  test("a revoked invitation opens nothing, and only owners invite", async ({ baseURL }) => {
    const owner = await admin(baseURL!);
    const { url, invitation } = await (await owner.post("/api/admin/invitations", { data: { email: "max@example.test", role: "owner" } })).json();
    expect((await owner.delete(`/api/admin/invitations/${invitation.id}`)).status()).toBe(200);
    const max = await client(baseURL!);
    expect((await max.post(`/api/admin/invite/${url.split("/admin/invite/")[1]}`, { data: { password: "a-long-password" } })).status()).toBe(404);
    expect((await owner.post("/api/admin/invitations", { data: { email: "not-an-email", role: "owner" } })).status()).toBe(400);
    expect((await max.post("/api/admin/invitations", { data: { email: "x@example.test", role: "owner" } })).status()).toBe(401);
  });
});
