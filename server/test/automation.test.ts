import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { sha256 } from "../src/lib/crypto.js";
import { diffForNotifications } from "../src/modules/automation/service.js";
import { snapshotSchema } from "../src/modules/automation/schema.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();

const snapshot = (over: object = {}) => ({
  version: 1,
  generatedAt: new Date().toISOString(),
  healthy: true,
  stats: { videosGenerated: 12, videosPublished: 9, awaitingApproval: 1, ideasProposed: 2, totalViews: 4200 },
  channels: [{ name: "Curious Facts", connected: true, uploadsLeftToday: 5 }],
  awaiting: [{ id: 41, title: "Why octopuses have three hearts", durationS: 38, qcScore: 0.91 }],
  ideas: [{ id: 7, title: "The loudest sound ever recorded", score: 82 }],
  runs: [{ id: 300, kind: "production", status: "failed", stage: "voiceover", error: "Piper crashed" }],
  alerts: [],
  views: [{ date: "2026-12-03", views: 900 }],
  topVideos: [{ id: 30, title: "Honey never spoils", views: 2100 }],
  ...over,
});

async function linked() {
  const owner = await registerAgent(app, "Owner");
  const biz = (await owner.agent.post("/api/businesses").set(H).send({ name: "Shorts Factory" })).body.business;
  const res = await owner.agent.post(`/api/businesses/${biz.id}/automation/link`).set(H);
  expect(res.status).toBe(201);
  const sync = (body: object, token = res.body.token as string) =>
    request(app).post("/api/automation/sync").set("Authorization", `Bearer ${token}`).send(body);
  return { owner, biz, token: res.body.token as string, sync };
}

describe("Shorts Factory link", () => {
  it("stores only a hash of the sync token and shows the plaintext once", async () => {
    const { owner, biz, token } = await linked();
    expect(token).toMatch(/^sfk_/);
    const row = await prisma.automationLink.findUniqueOrThrow({ where: { businessId: biz.id } });
    expect(row.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const view = await owner.agent.get(`/api/businesses/${biz.id}/automation`);
    expect(JSON.stringify(view.body)).not.toContain(token);
    expect(view.body.link.tokenHint).toBe(token.slice(-4));
    expect(view.body.link.online).toBe(false);
  });

  it("rejects sync calls without a valid token, and the old token after rotation or unlink", async () => {
    const { owner, biz, token, sync } = await linked();
    expect((await request(app).post("/api/automation/sync").send({})).status).toBe(401);
    expect((await sync({}, "sfk_wrong")).status).toBe(401);
    expect((await sync({}, "not-a-token")).status).toBe(401);
    expect((await sync({})).status).toBe(200);

    const rotated = await owner.agent.post(`/api/businesses/${biz.id}/automation/link`).set(H);
    expect(rotated.status).toBe(200);
    expect((await sync({}, token)).status).toBe(401);
    expect((await sync({}, rotated.body.token)).status).toBe(200);

    expect((await owner.agent.delete(`/api/businesses/${biz.id}/automation/link`).set(H).send({})).status).toBe(200);
    expect((await sync({}, rotated.body.token)).status).toBe(401);
  });

  it("validates the snapshot and drops unknown fields", async () => {
    const { owner, biz, sync } = await linked();
    expect((await sync({ snapshot: { ...snapshot(), version: 2 } })).status).toBe(400);
    expect((await sync({ snapshot: snapshot({ awaiting: [{ id: -1, title: "x" }] }) })).status).toBe(400);
    expect((await sync({ snapshot: snapshot({ awaiting: Array.from({ length: 21 }, (_, i) => ({ id: i + 1, title: "x" })) }) })).status).toBe(400);
    expect((await sync({ snapshot: { ...snapshot(), secretPath: "/Users/sam/.env" } })).status).toBe(200);
    const view = await owner.agent.get(`/api/businesses/${biz.id}/automation`);
    expect(view.body.link.online).toBe(true);
    expect(view.body.link.snapshot.awaiting[0].title).toBe("Why octopuses have three hearts");
    expect(JSON.stringify(view.body)).not.toContain("secretPath");
  });

  it("queues an action, hands it to the computer once, and records the result", async () => {
    const { owner, biz, sync } = await linked();
    await sync({ snapshot: snapshot() });
    const q = await owner.agent.post(`/api/businesses/${biz.id}/automation/commands`).set(H).send({ action: "approve_video", targetId: 41 });
    expect(q.status).toBe(201);
    expect(q.body.command.label).toContain("octopuses");
    // Asking twice doesn't queue it twice.
    const again = await owner.agent.post(`/api/businesses/${biz.id}/automation/commands`).set(H).send({ action: "approve_video", targetId: 41 });
    expect(again.body.duplicate).toBe(true);

    const first = await sync({});
    expect(first.body.commands).toEqual([{ id: q.body.command.id, action: "approve_video", params: { id: 41 } }]);
    expect((await sync({})).body.commands).toEqual([]);

    await sync({ results: [{ id: q.body.command.id, ok: true, message: "Approved; publishes at 18:00" }] });
    const view = await owner.agent.get(`/api/businesses/${biz.id}/automation`);
    expect(view.body.commands[0]).toMatchObject({ status: "DONE", resultMessage: "Approved; publishes at 18:00" });
  });

  it("only accepts actions on items the computer reported", async () => {
    const { owner, biz, sync } = await linked();
    await sync({ snapshot: snapshot() });
    const post = (body: object) => owner.agent.post(`/api/businesses/${biz.id}/automation/commands`).set(H).send(body);
    expect((await post({ action: "approve_video", targetId: 999 })).status).toBe(409);
    expect((await post({ action: "approve_video" })).status).toBe(400);
    expect((await post({ action: "delete_everything" })).status).toBe(400);
    expect((await post({ action: "retry_run", targetId: 300 })).status).toBe(201);
    expect((await post({ action: "run_discovery" })).status).toBe(201);
  });

  it("only owners and admins can approve publishing; viewers can't queue anything; other users see nothing", async () => {
    const { owner, biz, token, sync } = await linked();
    await sync({ snapshot: snapshot() });
    const member = await registerAgent(app, "Member");
    const viewer = await registerAgent(app, "Viewer");
    const stranger = await registerAgent(app, "Stranger");
    await prisma.membership.createMany({ data: [{ userId: member.user.id, businessId: biz.id, role: "MEMBER" }, { userId: viewer.user.id, businessId: biz.id, role: "VIEWER" }] });
    const post = (a: typeof owner, body: object) => a.agent.post(`/api/businesses/${biz.id}/automation/commands`).set(H).send(body);

    expect((await post(member, { action: "approve_video", targetId: 41 })).status).toBe(403);
    expect((await post(member, { action: "reject_video", targetId: 41 })).status).toBe(201);
    expect((await post(viewer, { action: "run_discovery" })).status).toBe(403);
    expect((await viewer.agent.get(`/api/businesses/${biz.id}/automation`)).status).toBe(200);
    expect((await member.agent.post(`/api/businesses/${biz.id}/automation/link`).set(H)).status).toBe(403);

    expect((await stranger.agent.get(`/api/businesses/${biz.id}/automation`)).status).toBe(404);
    expect((await post(stranger, { action: "run_discovery" })).status).toBe(404);
    expect((await stranger.agent.delete(`/api/businesses/${biz.id}/automation/link`).set(H).send({})).status).toBe(404);
    // A sync token is tied to one business; results for another link's commands are ignored.
    const other = await linked();
    await other.sync({ snapshot: snapshot() });
    const cmd = (await other.owner.agent.post(`/api/businesses/${other.biz.id}/automation/commands`).set(H).send({ action: "run_discovery" })).body.command;
    await other.sync({});
    await request(app).post("/api/automation/sync").set("Authorization", `Bearer ${token}`).send({ results: [{ id: cmd.id, ok: false, message: "hijack" }] });
    expect((await prisma.automationCommand.findUniqueOrThrow({ where: { id: cmd.id } })).status).toBe("SENT");
  });

  it("notifies owners about new videos waiting and new alerts, but not on the first sync", async () => {
    const { owner, biz, sync } = await linked();
    await sync({ snapshot: snapshot() });
    expect(await prisma.notification.count({ where: { userId: owner.user.id, businessId: biz.id } })).toBe(0);
    await sync({
      snapshot: snapshot({
        awaiting: [...snapshot().awaiting, { id: 42, title: "Lightning is hotter than the sun" }],
        alerts: [{ at: "2026-12-04 15:00", text: "voiceover run 301 failed" }],
      }),
    });
    const notes = await prisma.notification.findMany({ where: { userId: owner.user.id, businessId: biz.id }, orderBy: { createdAt: "asc" } });
    expect(notes.map((n) => n.type).sort()).toEqual(["APPROVAL_WAITING", "SYSTEM"]);
    expect(notes.find((n) => n.type === "APPROVAL_WAITING")!.body).toBe("Lightning is hotter than the sun");
  });

  it("expires actions the computer never collected", async () => {
    const { owner, biz, sync } = await linked();
    await sync({ snapshot: snapshot() });
    const cmd = (await owner.agent.post(`/api/businesses/${biz.id}/automation/commands`).set(H).send({ action: "run_discovery" })).body.command;
    await prisma.automationCommand.update({ where: { id: cmd.id }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
    expect((await sync({})).body.commands).toEqual([]);
    expect((await prisma.automationCommand.findUniqueOrThrow({ where: { id: cmd.id } })).status).toBe("EXPIRED");
  });
});

describe("snapshot diff", () => {
  it("returns nothing on first sight", () => {
    const s = snapshotSchema.parse(snapshot());
    expect(diffForNotifications(null, s)).toEqual({ videos: [], alerts: [] });
  });
});
