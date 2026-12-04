import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { H, STRONG, registerAgent } from "./helpers.js";

const app = createApp();
afterEach(() => { vi.unstubAllGlobals(); env.TURNSTILE_SECRET_KEY = ""; env.TURNSTILE_SITE_KEY = ""; });

describe("field tampering (mass assignment)", () => {
  it("ignores fields a person isn't allowed to set: ids, owners, roles, timestamps, other businesses", async () => {
    const a = await registerAgent(app);
    const other = await registerAgent(app);
    const foreign = (await other.agent.post("/api/businesses").set(H).send({ name: "Foreign" })).body.business;
    const created = await a.agent.post("/api/businesses").set(H).send({ name: "Mine", id: "hacked-id", isDemo: true, archivedAt: new Date().toISOString(), memberships: { create: { userId: other.user.id, role: "OWNER" } } });
    expect(created.status).toBe(201);
    const biz = created.body.business;
    expect(biz.id).not.toBe("hacked-id");
    expect(biz.isDemo).toBe(false);
    expect(await prisma.membership.count({ where: { businessId: biz.id } })).toBe(1);

    const task = await a.agent.post(`/api/businesses/${biz.id}/tasks`).set(H).send({ title: "Pay VAT", businessId: foreign.id, createdById: other.user.id, status: "DONE", completedAt: "2020-01-01" });
    expect(task.status).toBe(201);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.body.task.id } });
    expect(row.businessId).toBe(biz.id);
    expect(row.createdById).toBe(a.user.id);

    // Moving a task into someone else's business by PATCH doesn't work
    await a.agent.patch(`/api/tasks/${row.id}`).set(H).send({ businessId: foreign.id, title: "Renamed" });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: row.id } })).businessId).toBe(biz.id);

    // Registration can't set MFA flags or a role
    const r = await request(app).post("/api/auth/register").set(H).send({ name: "Eve", email: `eve${Date.now()}@example.com`, password: STRONG, mfaEnabled: true, failedLoginCount: -100, role: "OWNER" });
    expect(r.status).toBe(201);
    const eve = await prisma.user.findUniqueOrThrow({ where: { id: r.body.user.id } });
    expect(eve.mfaEnabled).toBe(false);
    expect(eve.failedLoginCount).toBe(0);
  });
});

describe("bot protection", () => {
  it("rejects sign-ups and sign-ins that fill the hidden honeypot field", async () => {
    const reg = await request(app).post("/api/auth/register").set(H).send({ name: "Bot", email: `bot${Date.now()}@example.com`, password: STRONG, website: "http://spam.example" });
    expect(reg.status).toBe(400);
    expect(reg.body.error.code).toBe("bot_suspected");
    const { email } = await registerAgent(app);
    expect((await request(app).post("/api/auth/login").set(H).send({ email, password: STRONG, website: "x" })).status).toBe(400);
  });

  it("requires a valid Cloudflare Turnstile token when configured, and only then shows the site key", async () => {
    expect((await request(app).get("/api/auth/config")).body).toEqual({ turnstileSiteKey: null });
    env.TURNSTILE_SITE_KEY = "site-key"; env.TURNSTILE_SECRET_KEY = "secret-key";
    expect((await request(app).get("/api/auth/config")).body).toEqual({ turnstileSiteKey: "site-key" });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: URLSearchParams }) => {
      calls.push(String(init.body));
      return new Response(JSON.stringify({ success: init.body.get("response") === "good-token" }), { status: 200 });
    }));
    const body = (t?: string) => ({ name: "Human", email: `h${Date.now()}${Math.random()}@example.com`, password: STRONG, ...(t ? { turnstileToken: t } : {}) });
    expect((await request(app).post("/api/auth/register").set(H).send(body())).body.error.code).toBe("captcha_required");
    expect((await request(app).post("/api/auth/register").set(H).send(body("bad-token"))).body.error.code).toBe("captcha_failed");
    expect((await request(app).post("/api/auth/register").set(H).send(body("good-token"))).status).toBe(201);
    expect(calls[0]).toContain("secret=secret-key");
  });
});

describe("headers and webhook echo", () => {
  it("sends a Permissions-Policy that disables unused browser features", async () => {
    const res = await request(app).get("/api/health");
    expect(res.headers["permissions-policy"]).toContain("camera=()");
    expect(res.headers["permissions-policy"]).toContain("publickey-credentials-get=(self)");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
  });
});
