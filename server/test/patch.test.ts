import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();

describe("partial updates", () => {
  it("a partial edit keeps the fields it didn't mention", async () => {
    const o = await registerAgent(app);
    const biz = (await o.agent.post("/api/businesses").set(H).send({ name: "Cafe" })).body.business;
    const t = (await o.agent.post(`/api/businesses/${biz.id}/tasks`).set(H).send({ title: "Pay rent", priority: "URGENT" })).body.task;
    const done = (await o.agent.patch(`/api/businesses/${biz.id}/tasks/${t.id}`).set(H).send({ status: "DONE" })).body.task;
    expect(done).toMatchObject({ status: "DONE", priority: "URGENT" });
    expect(done.completedAt).toBeTruthy();
  });

  it("renaming a business doesn't turn AI access back on or reset its settings", async () => {
    const o = await registerAgent(app);
    const biz = (await o.agent.post("/api/businesses").set(H).send({ name: "Cafe", currency: "EUR", aiAccessEnabled: false, brandColor: "#112233" })).body.business;
    const r = await o.agent.patch(`/api/businesses/${biz.id}`).set(H).send({ name: "Cafe Two" });
    expect(r.status).toBe(200);
    expect(r.body.business).toMatchObject({ name: "Cafe Two", currency: "EUR", aiAccessEnabled: false, brandColor: "#112233" });
  });
});
