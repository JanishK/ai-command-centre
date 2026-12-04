import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { totp } from "../src/lib/totp.js";
import { prisma } from "../src/lib/prisma.js";
import { H, STRONG, registerAgent } from "./helpers.js";

const app = createApp();

describe("auth", () => {
  it("rejects weak passwords", async () => {
    const res = await request(app).post("/api/auth/register").set(H).send({ name: "A", email: "weak@example.com", password: "password123" });
    expect(res.status).toBe(400);
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it("blocks state-changing requests without the CSRF header", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "x@example.com", password: "whatever" });
    expect(res.status).toBe(403);
  });

  it("blocks requests from a foreign Origin", async () => {
    const res = await request(app).post("/api/auth/login").set(H).set("Origin", "https://evil.example").send({ email: "x@example.com", password: "x" });
    expect(res.status).toBe(403);
  });

  it("sets an httpOnly SameSite=Strict session cookie and never stores the raw token", async () => {
    const email = `cookie${Date.now()}@example.com`;
    const res = await request(app).post("/api/auth/register").set(H).send({ name: "Cookie", email, password: STRONG });
    const cookie = res.headers["set-cookie"]![0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const raw = cookie.split(";")[0]!.split("=")[1]!;
    const stored = await prisma.session.findFirst({ where: { user: { email } } });
    expect(stored!.tokenHash).not.toContain(raw);
  });

  it("uses a generic error for unknown email and wrong password", async () => {
    const { email } = await registerAgent(app);
    const a = await request(app).post("/api/auth/login").set(H).send({ email, password: "Wrong-Password-123" });
    const b = await request(app).post("/api/auth/login").set(H).send({ email: "nobody@example.com", password: "Wrong-Password-123" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it("locks the account after 5 failed attempts", async () => {
    const { email } = await registerAgent(app);
    for (let i = 0; i < 5; i++) await request(app).post("/api/auth/login").set(H).send({ email, password: "Wrong-Password-123" });
    const res = await request(app).post("/api/auth/login").set(H).send({ email, password: STRONG });
    expect(res.status).toBe(423);
  });

  it("full MFA lifecycle: setup, enable, two-step login, recovery code single use", async () => {
    const { agent, email } = await registerAgent(app);
    const setup = await agent.post("/api/auth/mfa/setup").set(H).send({ password: STRONG });
    expect(setup.status).toBe(200);
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png/);
    const secret: string = setup.body.secret;

    const bad = await agent.post("/api/auth/mfa/enable").set(H).send({ code: "000000" });
    expect(bad.status).toBe(400);
    const enable = await agent.post("/api/auth/mfa/enable").set(H).send({ code: totp(secret) });
    expect(enable.status).toBe(200);
    expect(enable.body.recoveryCodes).toHaveLength(10);
    const stored = await prisma.user.findUnique({ where: { email } });
    expect(stored!.mfaSecretEnc).not.toContain(secret); // encrypted at rest

    // Password alone no longer gives access
    const fresh = request.agent(app);
    const login = await fresh.post("/api/auth/login").set(H).send({ email, password: STRONG });
    expect(login.body).toEqual({ mfaRequired: true, passkeyAvailable: false });
    expect((await fresh.get("/api/businesses")).status).toBe(401);
    expect((await fresh.get("/api/auth/me")).body.mfaRequired).toBe(true);

    const verify = await fresh.post("/api/auth/mfa/verify").set(H).send({ code: totp(secret) });
    expect(verify.status).toBe(200);
    expect((await fresh.get("/api/businesses")).status).toBe(200);

    // Recovery code works once only
    const rc = enable.body.recoveryCodes[0];
    const r1 = request.agent(app);
    await r1.post("/api/auth/login").set(H).send({ email, password: STRONG });
    expect((await r1.post("/api/auth/mfa/verify").set(H).send({ recoveryCode: rc })).status).toBe(200);
    const r2 = request.agent(app);
    await r2.post("/api/auth/login").set(H).send({ email, password: STRONG });
    expect((await r2.post("/api/auth/mfa/verify").set(H).send({ recoveryCode: rc })).status).toBe(401);
  });

  it("logout revokes the session server-side", async () => {
    const { agent } = await registerAgent(app);
    expect((await agent.get("/api/businesses")).status).toBe(200);
    await agent.post("/api/auth/logout").set(H);
    expect((await agent.get("/api/businesses")).status).toBe(401);
  });

  it("revoking other sessions signs out other devices", async () => {
    const { agent, email } = await registerAgent(app);
    const other = request.agent(app);
    await other.post("/api/auth/login").set(H).send({ email, password: STRONG });
    expect((await other.get("/api/businesses")).status).toBe(200);
    const res = await agent.post("/api/security/sessions/revoke-others").set(H);
    expect(res.body.revoked).toBeGreaterThanOrEqual(1);
    expect((await other.get("/api/businesses")).status).toBe(401);
    expect((await agent.get("/api/businesses")).status).toBe(200);
  });

  it("password change invalidates other sessions but keeps the current one", async () => {
    const { agent, email } = await registerAgent(app);
    const other = request.agent(app);
    await other.post("/api/auth/login").set(H).send({ email, password: STRONG });
    const res = await agent.post("/api/auth/password").set(H).send({ currentPassword: STRONG, newPassword: "Another-Strong-Pass-42" });
    expect(res.status).toBe(200);
    expect((await other.get("/api/businesses")).status).toBe(401);
    expect((await agent.get("/api/businesses")).status).toBe(200);
  });
});
