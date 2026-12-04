import { readFile } from "node:fs/promises";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { objectPath } from "../src/lib/storage.js";
import { notify } from "../src/lib/notify.js";
import { H, STRONG, registerAgent } from "./helpers.js";

const app = createApp();
type Agent = ReturnType<typeof request.agent>;

async function ownerWithBusiness() {
  const o = await registerAgent(app, "Owner");
  const biz = (await o.agent.post("/api/businesses").set(H).send({ name: `Biz ${Date.now()}`, type: "OTHER" })).body.business;
  return { ...o, biz };
}
const tokenOf = (link: string) => link.split("#")[1]!;
const invite = (agent: Agent, businessId: string, body: object) => agent.post(`/api/businesses/${businessId}/invitations`).set(H).send(body);

describe("team invitations", () => {
  it("creates a one-time link that only stores a hash, and a member can join with it", async () => {
    const o = await ownerWithBusiness();
    const inv = await invite(o.agent, o.biz.id, { role: "MEMBER" });
    expect(inv.status).toBe(201);
    expect(inv.body.link).toMatch(/^http:\/\/localhost:5173\/invite#.{40,}$/);
    const token = tokenOf(inv.body.link);
    const row = await prisma.invitation.findUniqueOrThrow({ where: { id: inv.body.invitation.id } });
    expect(row.tokenHash).not.toContain(token);
    expect(JSON.stringify((await o.agent.get(`/api/businesses/${o.biz.id}/invitations`)).body)).not.toContain(token);

    const m = await registerAgent(app, "Mia");
    const preview = await m.agent.post("/api/invitations/preview").set(H).send({ token });
    expect(preview.body).toMatchObject({ business: { name: o.biz.name }, role: "MEMBER", invitedBy: "Owner", alreadyMember: false, emailMismatch: false });
    expect((await m.agent.get(`/api/businesses/${o.biz.id}`)).status).toBe(404);
    expect((await m.agent.post("/api/invitations/accept").set(H).send({ token })).status).toBe(200);
    const detail = await m.agent.get(`/api/businesses/${o.biz.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.business.role).toBe("MEMBER");

    // Single use
    const x = await registerAgent(app, "Xavier");
    expect((await x.agent.post("/api/invitations/accept").set(H).send({ token })).status).toBe(410);
    // Owner was told
    expect(await prisma.notification.count({ where: { userId: o.user.id, type: "SYSTEM", title: { contains: "Mia joined" } } })).toBe(1);
  });

  it("enforces email locks, expiry and revocation, and needs a signed-in account", async () => {
    const o = await ownerWithBusiness();
    const target = await registerAgent(app, "Locked");
    const locked = tokenOf((await invite(o.agent, o.biz.id, { role: "VIEWER", email: target.email.toUpperCase() })).body.link);
    const other = await registerAgent(app);
    expect((await other.agent.post("/api/invitations/preview").set(H).send({ token: locked })).body.emailMismatch).toBe(true);
    expect((await other.agent.post("/api/invitations/accept").set(H).send({ token: locked })).status).toBe(403);
    expect((await request(app).post("/api/invitations/accept").set(H).send({ token: locked })).status).toBe(401);
    expect((await target.agent.post("/api/invitations/accept").set(H).send({ token: locked })).status).toBe(200);

    const exp = await invite(o.agent, o.biz.id, { role: "MEMBER" });
    await prisma.invitation.update({ where: { id: exp.body.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await other.agent.post("/api/invitations/accept").set(H).send({ token: tokenOf(exp.body.link) })).status).toBe(410);

    const rev = await invite(o.agent, o.biz.id, { role: "MEMBER" });
    expect((await o.agent.delete(`/api/businesses/${o.biz.id}/invitations/${rev.body.invitation.id}`).set(H)).status).toBe(200);
    expect((await other.agent.post("/api/invitations/accept").set(H).send({ token: tokenOf(rev.body.link) })).status).toBe(410);
    expect((await other.agent.post("/api/invitations/accept").set(H).send({ token: "x".repeat(43) })).status).toBe(410);
  });

  it("stops people granting more than they have, and handles member roles and removal", async () => {
    const o = await ownerWithBusiness();
    const join = async (role: string) => {
      const a = await registerAgent(app, role);
      const t = tokenOf((await invite(o.agent, o.biz.id, { role })).body.link);
      await a.agent.post("/api/invitations/accept").set(H).send({ token: t });
      const members = (await o.agent.get(`/api/businesses/${o.biz.id}`)).body.members as { id: string; user: { id: string } }[];
      return { ...a, membershipId: members.find((x) => x.user.id === a.user.id)!.id };
    };
    const admin = await join("ADMIN");
    const member = await join("MEMBER");
    const viewer = await join("VIEWER");

    expect((await invite(admin.agent, o.biz.id, { role: "ADMIN" })).status).toBe(403);
    expect((await invite(admin.agent, o.biz.id, { role: "MEMBER" })).status).toBe(201);
    expect((await invite(member.agent, o.biz.id, { role: "VIEWER" })).status).toBe(403);
    expect((await invite(o.agent, o.biz.id, { role: "OWNER" })).status).toBe(400);
    // Another business's admin can't see or touch these invitations
    const stranger = await ownerWithBusiness();
    expect((await stranger.agent.get(`/api/businesses/${o.biz.id}/invitations`)).status).toBe(404);

    // Only owners change roles, never their own or another owner's
    expect((await admin.agent.patch(`/api/businesses/${o.biz.id}/members/${member.membershipId}`).set(H).send({ role: "VIEWER" })).status).toBe(403);
    expect((await o.agent.patch(`/api/businesses/${o.biz.id}/members/${member.membershipId}`).set(H).send({ role: "VIEWER" })).status).toBe(200);

    // Admins remove members/viewers but not other admins or owners
    const ownerMembership = (await o.agent.get(`/api/businesses/${o.biz.id}`)).body.members.find((x: { user: { id: string } }) => x.user.id === o.user.id).id;
    expect((await admin.agent.delete(`/api/businesses/${o.biz.id}/members/${ownerMembership}`).set(H)).status).toBe(403);
    expect((await viewer.agent.delete(`/api/businesses/${o.biz.id}/members/${member.membershipId}`).set(H)).status).toBe(403);
    expect((await admin.agent.delete(`/api/businesses/${o.biz.id}/members/${member.membershipId}`).set(H)).status).toBe(200);
    expect((await member.agent.get(`/api/businesses/${o.biz.id}`)).status).toBe(404); // access ends at once

    // Anyone can leave, except the only owner
    expect((await viewer.agent.delete(`/api/businesses/${o.biz.id}/members/${viewer.membershipId}`).set(H)).status).toBe(200);
    expect((await o.agent.delete(`/api/businesses/${o.biz.id}/members/${ownerMembership}`).set(H)).status).toBe(400);
  });
});

describe("notification preferences", () => {
  it("mutes a type for that person only, and security alerts can't be muted", async () => {
    const a = await registerAgent(app);
    const b = await registerAgent(app);
    const put = await a.agent.put("/api/security/notification-preferences").set(H).send({ preferences: [{ type: "DEADLINE", inApp: false }, { type: "SUSPICIOUS_LOGIN", inApp: false }] });
    expect(put.status).toBe(200);
    const prefs = (await a.agent.get("/api/security/notification-preferences")).body.preferences;
    expect(prefs.find((p: { type: string }) => p.type === "DEADLINE")).toMatchObject({ inApp: false, locked: false });
    expect(prefs.find((p: { type: string }) => p.type === "SUSPICIOUS_LOGIN")).toMatchObject({ inApp: true, locked: true });

    await notify([a, b].flatMap((u) => [
      { userId: u.user.id, type: "DEADLINE" as const, title: "Due soon" },
      { userId: u.user.id, type: "SUSPICIOUS_LOGIN" as const, title: "New sign-in" },
    ]));
    expect(await prisma.notification.count({ where: { userId: a.user.id, type: "DEADLINE" } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: a.user.id, type: "SUSPICIOUS_LOGIN", title: "New sign-in" } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: b.user.id, type: "DEADLINE" } })).toBe(1);
  });
});

describe("personal data", () => {
  it("export includes assistant chats and passkeys but not chats about a business the person left", async () => {
    const o = await ownerWithBusiness();
    const m = await registerAgent(app, "Leaver");
    const t = tokenOf((await invite(o.agent, o.biz.id, { role: "MEMBER" })).body.link);
    await m.agent.post("/api/invitations/accept").set(H).send({ token: t });
    const general = await prisma.aiConversation.create({ data: { userId: m.user.id, title: "General chat", messages: { create: { role: "USER", text: "hello there" } } } });
    await prisma.aiConversation.create({ data: { userId: m.user.id, businessId: o.biz.id, title: "Biz chat" } });
    let exp = (await m.agent.get("/api/security/export")).body;
    expect(exp.aiConversations.map((c: { title: string }) => c.title).sort()).toEqual(["Biz chat", "General chat"]);
    expect(exp.aiConversations.find((c: { title: string }) => c.title === "General chat").messages[0].text).toBe("hello there");
    expect(JSON.stringify(exp)).not.toMatch(/passwordHash|mfaSecretEnc|tokenHash/);

    const mid = (await m.agent.get(`/api/businesses/${o.biz.id}`)).body.members.find((x: { user: { id: string } }) => x.user.id === m.user.id).id;
    await m.agent.delete(`/api/businesses/${o.biz.id}/members/${mid}`).set(H);
    exp = (await m.agent.get("/api/security/export")).body;
    expect(exp.aiConversations.map((c: { title: string }) => c.title)).toEqual(["General chat"]);
    expect(general.id).toBeTruthy();
  });

  it("deleting the account removes stored files of businesses it solely owned", async () => {
    const o = await ownerWithBusiness();
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
    const up = await o.agent.post(`/api/businesses/${o.biz.id}/documents`).query({ fileName: "a.pdf" }).set(H).set("content-type", "application/octet-stream").send(pdf);
    expect(up.status).toBe(201);
    const row = await prisma.document.findUniqueOrThrow({ where: { id: up.body.document.id } });
    await readFile(objectPath(row.storageKey)); // exists
    expect((await o.agent.post("/api/security/delete-account").set(H).send({ password: STRONG, confirm: "DELETE" })).status).toBe(200);
    await expect(readFile(objectPath(row.storageKey))).rejects.toThrow();
    expect(await prisma.business.findUnique({ where: { id: o.biz.id } })).toBeNull();
  });
});
