import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { H, STRONG, registerAgent } from "./helpers.js";

const app = createApp();

type Handler = (url: string, init?: RequestInit) => unknown;
function mockFetch(handler: Handler) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const body = handler(String(url), init);
    return new Response(JSON.stringify(body ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const googleApi = (scope: string, address = "owner@gmail.example") => (url: string) => {
  if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.ACCESS", refresh_token: "1//REFRESH", expires_in: 3600, scope };
  if (url.includes("/users/me/profile")) return { emailAddress: address };
  if (url.includes("/users/me/threads")) return { threads: [] };
  if (url.startsWith("https://oauth2.googleapis.com/revoke")) return {};
  return {};
};

async function ownerWithBusiness() {
  const owner = await registerAgent(app);
  const biz = (await owner.agent.post("/api/businesses").set(H).send({ name: "Real Biz" })).body.business;
  return { ...owner, businessId: biz.id as string };
}

async function connectGoogle(agent: ReturnType<typeof request.agent>, businessId: string, scope = "openid email https://www.googleapis.com/auth/gmail.readonly") {
  const start = await agent.post(`/api/businesses/${businessId}/email/connect/google`).set(H);
  const state = new URL(start.body.authUrl).searchParams.get("state")!;
  mockFetch(googleApi(scope));
  return agent.post("/api/email/oauth/google/complete").set(H).send({ code: "auth-code", state });
}

describe("OAuth connection flow", () => {
  it("builds a PKCE authorisation URL with read-only scopes only", async () => {
    const { agent, businessId } = await ownerWithBusiness();
    const res = await agent.post(`/api/businesses/${businessId}/email/connect/google`).set(H);
    const url = new URL(res.body.authUrl);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:5173/oauth/callback/google");
    expect(url.searchParams.get("scope")).toContain("gmail.readonly");
    expect(url.searchParams.get("scope")).not.toContain("compose");
    const ms = new URL((await agent.post(`/api/businesses/${businessId}/email/connect/microsoft`).set(H)).body.authUrl);
    expect(ms.searchParams.get("scope")).toContain("Mail.Read");
    expect(ms.searchParams.get("scope")).not.toContain("Mail.Send");
  });

  it("stores tokens encrypted, links the mailbox, and starts without send permission", async () => {
    const { agent, businessId } = await ownerWithBusiness();
    const res = await connectGoogle(agent, businessId);
    expect(res.status).toBe(200);
    expect(res.body.account).toMatchObject({ address: "owner@gmail.example", canSend: false });
    const cred = await prisma.oAuthCredential.findFirstOrThrow({ where: { integration: { businessId } } });
    expect(cred.accessTokenEnc).not.toContain("ya29");
    expect(cred.refreshTokenEnc).not.toContain("REFRESH");
  });

  it("never returns tokens, secrets or hashes from any screen's API", async () => {
    const { agent, businessId } = await ownerWithBusiness();
    await connectGoogle(agent, businessId);
    const paths = ["/api/auth/me", "/api/email/accounts", "/api/integrations", `/api/businesses/${businessId}`, "/api/businesses",
      "/api/security/sessions", "/api/security/login-history", "/api/security/audit-log", "/api/security/export", "/api/dashboard", "/api/email/threads"];
    for (const p of paths) {
      const res = await agent.get(p);
      expect(res.status, p).toBe(200);
      const body = JSON.stringify(res.body);
      expect(body, p).not.toMatch(/ya29|REFRESH|accessTokenEnc|refreshTokenEnc|passwordHash|mfaSecretEnc|tokenHash|codeVerifier|client_secret|ENCRYPTION_KEY/);
    }
  });

  it("rejects a state from another session (OAuth login CSRF) and reused states", async () => {
    const { agent, businessId, email } = await ownerWithBusiness();
    const start = await agent.post(`/api/businesses/${businessId}/email/connect/google`).set(H);
    const state = new URL(start.body.authUrl).searchParams.get("state")!;
    const other = request.agent(app);
    await other.post("/api/auth/login").set(H).send({ email, password: STRONG });
    mockFetch(googleApi("openid"));
    expect((await other.post("/api/email/oauth/google/complete").set(H).send({ code: "c", state })).status).toBe(400);
    // the failed attempt consumed it, so it can't be replayed either
    expect((await agent.post("/api/email/oauth/google/complete").set(H).send({ code: "c", state })).status).toBe(400);
  });

  it("requests send permission separately and only for the same mailbox", async () => {
    const { agent, businessId } = await ownerWithBusiness();
    const accountId = (await connectGoogle(agent, businessId)).body.account.id;
    const start = await agent.post(`/api/email/accounts/${accountId}/enable-send`).set(H);
    const url = new URL(start.body.authUrl);
    expect(url.searchParams.get("scope")).toContain("gmail.compose");
    expect(url.searchParams.get("include_granted_scopes")).toBe("true");
    // signing in as a different Google account is refused
    mockFetch(googleApi("https://www.googleapis.com/auth/gmail.compose", "someone.else@gmail.example"));
    expect((await agent.post("/api/email/oauth/google/complete").set(H).send({ code: "c", state: url.searchParams.get("state") })).status).toBe(400);
    const again = new URL((await agent.post(`/api/email/accounts/${accountId}/enable-send`).set(H)).body.authUrl);
    mockFetch(googleApi("https://www.googleapis.com/auth/gmail.compose"));
    const ok = await agent.post("/api/email/oauth/google/complete").set(H).send({ code: "c", state: again.searchParams.get("state") });
    expect(ok.body.account.canSend).toBe(true);
  });

  it("disconnecting revokes at Google and deletes tokens and synced mail", async () => {
    const { agent, businessId } = await ownerWithBusiness();
    const accountId = (await connectGoogle(agent, businessId)).body.account.id;
    const calls = mockFetch(googleApi(""));
    const res = await agent.delete(`/api/email/accounts/${accountId}`).set(H);
    expect(res.body.revocation).toBe("revoked");
    expect(calls.some((c) => c.url.startsWith("https://oauth2.googleapis.com/revoke"))).toBe(true);
    expect(await prisma.oAuthCredential.count({ where: { integration: { businessId } } })).toBe(0);
    expect(await prisma.emailAccount.count({ where: { businessId } })).toBe(0);
  });

  it("viewers can't connect accounts", async () => {
    const { businessId } = await ownerWithBusiness();
    const viewer = await registerAgent(app);
    await prisma.membership.create({ data: { userId: viewer.user.id, businessId, role: "VIEWER" } });
    expect((await viewer.agent.post(`/api/businesses/${businessId}/email/connect/google`).set(H)).status).toBe(403);
  });
});
