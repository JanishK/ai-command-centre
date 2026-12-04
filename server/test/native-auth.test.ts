import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { totp } from "../src/lib/totp.js";
import { H, STRONG, registerAgent } from "./helpers.js";

const app = createApp();
const IOS = { ...H, "x-client": "command-centre-ios" };

describe("iOS app sign-in (bearer tokens)", () => {
  it("issues a token in a header instead of a cookie, and accepts it as Bearer", async () => {
    const { email } = await registerAgent(app);
    const login = await request(app).post("/api/auth/login").set(IOS).send({ email, password: STRONG });
    expect(login.status).toBe(200);
    expect(login.headers["set-cookie"]).toBeUndefined();
    const token = login.headers["x-session-token"];
    expect(token).toMatch(/^[\w-]{40,}$/);
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app).get("/api/businesses").set(auth)).status).toBe(200);
    expect((await request(app).post("/api/businesses").set({ ...H, ...auth }).send({ name: "Phone Biz", type: "OTHER" })).status).toBe(201);
    // CSRF header still required on writes
    expect((await request(app).post("/api/businesses").set(auth).send({ name: "X", type: "OTHER" })).status).toBe(403);
    // Logout revokes it
    await request(app).post("/api/auth/logout").set({ ...H, ...auth });
    expect((await request(app).get("/api/businesses").set(auth)).status).toBe(401);
  });

  it("never gives a token to a browser page, and ignores Bearer from one", async () => {
    const { email } = await registerAgent(app);
    const fromBrowser = await request(app).post("/api/auth/login").set({ ...IOS, Origin: "http://localhost:5173" }).send({ email, password: STRONG });
    expect(fromBrowser.headers["x-session-token"]).toBeUndefined();
    expect(fromBrowser.headers["set-cookie"]).toBeDefined();
    const login = await request(app).post("/api/auth/login").set(IOS).send({ email, password: STRONG });
    const token = login.headers["x-session-token"];
    expect((await request(app).get("/api/businesses").set({ Authorization: `Bearer ${token}`, Origin: "http://localhost:5173" })).status).toBe(401);
  });

  it("works through two-factor: the pending token is replaced by a verified one", async () => {
    const { agent, email } = await registerAgent(app);
    const setup = await agent.post("/api/auth/mfa/setup").set(H).send({ password: STRONG });
    await agent.post("/api/auth/mfa/enable").set(H).send({ code: totp(setup.body.secret) });
    const login = await request(app).post("/api/auth/login").set(IOS).send({ email, password: STRONG });
    expect(login.body.mfaRequired).toBe(true);
    const pending = login.headers["x-session-token"];
    expect((await request(app).get("/api/businesses").set({ Authorization: `Bearer ${pending}` })).status).toBe(401);
    const verify = await request(app).post("/api/auth/mfa/verify").set({ ...IOS, Authorization: `Bearer ${pending}` }).send({ code: totp(setup.body.secret) });
    expect(verify.status).toBe(200);
    const full = verify.headers["x-session-token"];
    expect(full).not.toBe(pending);
    expect((await request(app).get("/api/businesses").set({ Authorization: `Bearer ${full}` })).status).toBe(200);
    expect((await request(app).get("/api/businesses").set({ Authorization: `Bearer ${pending}` })).status).toBe(401);
  });
});
