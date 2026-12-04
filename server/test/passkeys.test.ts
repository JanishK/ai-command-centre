import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { totp } from "../src/lib/totp.js";
import { prisma } from "../src/lib/prisma.js";
import { H, STRONG, registerAgent } from "./helpers.js";
import { SoftAuthenticator } from "./softAuthenticator.js";

const app = createApp();
const ORIGIN = "http://localhost:5173";

async function userWithMfa() {
  const r = await registerAgent(app);
  const setup = await r.agent.post("/api/auth/mfa/setup").set(H).send({ password: STRONG });
  const secret: string = setup.body.secret;
  expect((await r.agent.post("/api/auth/mfa/enable").set(H).send({ code: totp(secret) })).status).toBe(200);
  return { ...r, secret };
}

async function addPasskey(agent: ReturnType<typeof request.agent>, auth: SoftAuthenticator) {
  const opts = await agent.post("/api/auth/passkeys/register/options").set(H).send({ password: STRONG });
  expect(opts.status).toBe(200);
  return agent.post("/api/auth/passkeys/register/verify").set(H).send({ response: auth.register(opts.body.options.challenge), label: "Laptop" });
}

async function pendingLogin(email: string) {
  const a = request.agent(app);
  const login = await a.post("/api/auth/login").set(H).send({ email, password: STRONG });
  return { a, login };
}

describe("passkeys", () => {
  it("can only be added after authenticator-app 2FA, and needs the password", async () => {
    const { agent } = await registerAgent(app);
    expect((await agent.post("/api/auth/passkeys/register/options").set(H).send({ password: STRONG })).status).toBe(400);
    const m = await userWithMfa();
    expect((await m.agent.post("/api/auth/passkeys/register/options").set(H).send({})).status).toBe(400);
    expect((await m.agent.post("/api/auth/passkeys/register/options").set(H).send({ password: "Wrong-Password-1" })).status).toBe(401);
  });

  it("registers a passkey and signs in with it as the second factor", async () => {
    const { agent, email } = await userWithMfa();
    const auth = new SoftAuthenticator(ORIGIN, "localhost");
    const reg = await addPasskey(agent, auth);
    expect(reg.status).toBe(201);
    expect(reg.body.passkey.label).toBe("Laptop");
    const list = await agent.get("/api/auth/passkeys");
    expect(list.body.passkeys).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain("publicKey");

    // The same credential can't be registered twice
    expect((await addPasskey(agent, auth)).status).toBe(400);

    const { a, login } = await pendingLogin(email);
    expect(login.body).toEqual({ mfaRequired: true, passkeyAvailable: true });
    expect((await a.get("/api/businesses")).status).toBe(401);
    const opts = await a.post("/api/auth/mfa/passkey/options").set(H);
    expect(opts.status).toBe(200);
    expect(opts.body.options.allowCredentials[0].id).toBe(auth.id);
    const ok = await a.post("/api/auth/mfa/passkey/verify").set(H).send({ response: auth.assert(opts.body.options.challenge) });
    expect(ok.status).toBe(200);
    expect(ok.body.user.email).toBe(email);
    expect((await a.get("/api/businesses")).status).toBe(200);
    const stored = await prisma.passkey.findFirstOrThrow({ where: { credentialId: auth.id } });
    expect(stored.counter).toBe(1);
    expect(stored.lastUsedAt).not.toBeNull();
    // The verified session can't use the pending-only endpoints
    expect((await a.post("/api/auth/mfa/passkey/options").set(H)).status).toBe(401);
  });

  it("rejects a replayed challenge, the wrong origin, a foreign credential and an expired challenge", async () => {
    const { agent, email } = await userWithMfa();
    const auth = new SoftAuthenticator(ORIGIN, "localhost");
    await addPasskey(agent, auth);

    // Challenge is single use: a second verify with the same challenge fails
    const p1 = await pendingLogin(email);
    const o1 = await p1.a.post("/api/auth/mfa/passkey/options").set(H);
    const assertion = auth.assert(o1.body.options.challenge);
    const bad = await p1.a.post("/api/auth/mfa/passkey/verify").set(H).send({ response: auth.assert(o1.body.options.challenge, { origin: "https://evil.example" }) });
    expect(bad.status).toBe(401);
    expect((await p1.a.post("/api/auth/mfa/passkey/verify").set(H).send({ response: assertion })).status).toBe(400);

    // Another user's passkey can't complete this user's sign-in
    const other = await userWithMfa();
    const otherAuth = new SoftAuthenticator(ORIGIN, "localhost");
    await addPasskey(other.agent, otherAuth);
    const p2 = await pendingLogin(email);
    const o2 = await p2.a.post("/api/auth/mfa/passkey/options").set(H);
    expect((await p2.a.post("/api/auth/mfa/passkey/verify").set(H).send({ response: otherAuth.assert(o2.body.options.challenge) })).status).toBe(401);

    // Expired challenge
    const p3 = await pendingLogin(email);
    const o3 = await p3.a.post("/api/auth/mfa/passkey/options").set(H);
    await prisma.session.updateMany({ where: { webauthnChallenge: o3.body.options.challenge }, data: { webauthnChallengeAt: new Date(Date.now() - 6 * 60_000) } });
    expect((await p3.a.post("/api/auth/mfa/passkey/verify").set(H).send({ response: auth.assert(o3.body.options.challenge) })).status).toBe(400);

    // Failed attempts count towards the account lockout
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(u.failedLoginCount).toBeGreaterThan(0);
  });

  it("removing a passkey needs the password, and turning 2FA off removes all passkeys", async () => {
    const { agent, email, secret } = await userWithMfa();
    await addPasskey(agent, new SoftAuthenticator(ORIGIN, "localhost"));
    const [pk] = (await agent.get("/api/auth/passkeys")).body.passkeys;
    expect((await agent.delete(`/api/auth/passkeys/${pk.id}`).set(H).send({ password: "Wrong-Password-1" })).status).toBe(401);
    // Another user can't delete it
    const other = await registerAgent(app);
    expect((await other.agent.delete(`/api/auth/passkeys/${pk.id}`).set(H).send({ password: STRONG })).status).toBe(404);
    expect((await agent.delete(`/api/auth/passkeys/${pk.id}`).set(H).send({ password: STRONG })).status).toBe(200);

    await addPasskey(agent, new SoftAuthenticator(ORIGIN, "localhost"));
    expect((await agent.post("/api/auth/mfa/disable").set(H).send({ password: STRONG, code: totp(secret) })).status).toBe(200);
    expect(await prisma.passkey.count({ where: { user: { email } } })).toBe(0);
  });
});

describe("second-factor lockout", () => {
  it("re-entering the password does not reset failed code attempts, and a locked pending session can't keep guessing", async () => {
    const { email } = await userWithMfa();
    let last;
    for (let i = 0; i < 5; i++) {
      const { a } = await pendingLogin(email);
      last = a;
      expect((await a.post("/api/auth/mfa/verify").set(H).send({ code: "000000" })).status).toBe(401);
    }
    expect((await last!.post("/api/auth/mfa/verify").set(H).send({ code: "000000" })).status).toBe(423);
    expect((await request(app).post("/api/auth/login").set(H).send({ email, password: STRONG })).status).toBe(423);
  });
});
