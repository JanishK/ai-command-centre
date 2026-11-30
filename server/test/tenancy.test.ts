import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();

describe("business data isolation", () => {
  it("a user cannot read, edit, delete or add tasks to another user's business", async () => {
    const alice = await registerAgent(app, "Alice");
    const bob = await registerAgent(app, "Bob");
    const created = await alice.agent.post("/api/businesses").set(H).send({ name: "Alice Ltd" });
    expect(created.status).toBe(201);
    const id = created.body.business.id;

    expect((await bob.agent.get(`/api/businesses/${id}`)).status).toBe(404);
    expect((await bob.agent.patch(`/api/businesses/${id}`).set(H).send({ name: "Pwned" })).status).toBe(404);
    expect((await bob.agent.delete(`/api/businesses/${id}`).set(H).send({ confirmName: "Alice Ltd" })).status).toBe(404);
    expect((await bob.agent.post(`/api/businesses/${id}/tasks`).set(H).send({ title: "x" })).status).toBe(404);
    expect((await bob.agent.get(`/api/dashboard?businessId=${id}`)).status).toBe(404);
    expect((await bob.agent.get(`/api/tasks?businessId=${id}`)).status).toBe(404);
    const list = await bob.agent.get("/api/businesses");
    expect(list.body.businesses.find((b: { id: string }) => b.id === id)).toBeUndefined();
  });

  it("a task id from another business can't be modified through your own business", async () => {
    const alice = await registerAgent(app, "Alice");
    const bob = await registerAgent(app, "Bob");
    const aBiz = (await alice.agent.post("/api/businesses").set(H).send({ name: "A" })).body.business.id;
    const bBiz = (await bob.agent.post("/api/businesses").set(H).send({ name: "B" })).body.business.id;
    const task = (await alice.agent.post(`/api/businesses/${aBiz}/tasks`).set(H).send({ title: "Secret" })).body.task;
    const res = await bob.agent.patch(`/api/businesses/${bBiz}/tasks/${task.id}`).set(H).send({ title: "changed" });
    expect(res.status).toBe(404);
    expect((await prisma.task.findUnique({ where: { id: task.id } }))!.title).toBe("Secret");
  });

  it("viewers can read but not edit", async () => {
    const owner = await registerAgent(app, "Owner");
    const viewer = await registerAgent(app, "Viewer");
    const id = (await owner.agent.post("/api/businesses").set(H).send({ name: "Shared" })).body.business.id;
    await prisma.membership.create({ data: { userId: viewer.user.id, businessId: id, role: "VIEWER" } });
    expect((await viewer.agent.get(`/api/businesses/${id}`)).status).toBe(200);
    expect((await viewer.agent.patch(`/api/businesses/${id}`).set(H).send({ name: "x" })).status).toBe(403);
    expect((await viewer.agent.post(`/api/businesses/${id}/tasks`).set(H).send({ title: "x" })).status).toBe(403);
  });

  it("deleting a business requires the owner to type its name", async () => {
    const owner = await registerAgent(app);
    const id = (await owner.agent.post("/api/businesses").set(H).send({ name: "Delete Me" })).body.business.id;
    expect((await owner.agent.delete(`/api/businesses/${id}`).set(H).send({ confirmName: "wrong" })).status).toBe(400);
    expect((await owner.agent.delete(`/api/businesses/${id}`).set(H).send({ confirmName: "Delete Me" })).status).toBe(200);
  });

  it("writes an audit log entry for business changes", async () => {
    const owner = await registerAgent(app);
    const id = (await owner.agent.post("/api/businesses").set(H).send({ name: "Audited" })).body.business.id;
    await owner.agent.patch(`/api/businesses/${id}`).set(H).send({ vatNumber: "GB123456789" });
    const actions = (await prisma.auditLog.findMany({ where: { businessId: id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["business.create", "business.update"]));
  });
});
