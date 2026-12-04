import { createHash, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { decrypt, encrypt, sha256 } from "../../lib/crypto.js";
import { HttpError } from "../../lib/errors.js";
import type { Integration, IntegrationProvider } from "../../generated/prisma/client.js";
import { providerFetch, ProviderError } from "./providers/http.js";
import { notify } from "../../lib/notify.js";

// OAuth 2.0 authorization code flow with PKCE (S256) for Google and Microsoft.
// - Read-only scopes on first connect; compose/send requested later, separately.
// - `state` is random, stored hashed server-side, bound to the session that
//   started the flow, single-use and expires after 10 minutes.
// - The provider redirects to the web app, which POSTs code+state to the API
//   with the session cookie, so a flow can't be completed in another account.

export type OAuthProvider = "GOOGLE" | "MICROSOFT";
export type Purpose = "connect" | "enable_send" | "enable_calendar";

export const SCOPES: Record<OAuthProvider, Record<Purpose, string[]>> = {
  GOOGLE: {
    connect: ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"],
    enable_send: ["https://www.googleapis.com/auth/gmail.compose"],
    enable_calendar: ["https://www.googleapis.com/auth/calendar.events.readonly"],
  },
  MICROSOFT: {
    connect: ["openid", "email", "offline_access", "User.Read", "Mail.Read"],
    enable_send: ["offline_access", "Mail.ReadWrite", "Mail.Send"],
    enable_calendar: ["offline_access", "Calendars.Read"],
  },
};

const tenant = () => env.MICROSOFT_TENANT_ID;
const ENDPOINTS = {
  GOOGLE: { auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", revoke: "https://oauth2.googleapis.com/revoke" },
  MICROSOFT: { auth: () => `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/authorize`, token: () => `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/token` },
};

export const redirectUri = (p: OAuthProvider) => `${env.APP_ORIGIN}/oauth/callback/${p.toLowerCase()}`;

export function appCredentials(p: OAuthProvider) {
  const id = p === "GOOGLE" ? env.GOOGLE_CLIENT_ID : env.MICROSOFT_CLIENT_ID;
  const secret = p === "GOOGLE" ? env.GOOGLE_CLIENT_SECRET : env.MICROSOFT_CLIENT_SECRET;
  if (!id || !secret) throw new HttpError(409, `${p === "GOOGLE" ? "Google" : "Microsoft"} isn't set up on the server yet. Add its client ID and secret to the server's environment (see Integrations).`, "provider_not_configured");
  return { id, secret };
}

export async function startAuth(opts: { provider: OAuthProvider; purpose: Purpose; userId: string; sessionId: string; businessId: string; emailAccountId?: string; loginHint?: string }) {
  const { id } = appCredentials(opts.provider);
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await prisma.oAuthState.create({
    data: {
      stateHash: sha256(state), sessionId: opts.sessionId, userId: opts.userId, businessId: opts.businessId, provider: opts.provider,
      purpose: opts.purpose, emailAccountId: opts.emailAccountId, codeVerifierEnc: encrypt(verifier), expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  const params = new URLSearchParams({
    client_id: id, redirect_uri: redirectUri(opts.provider), response_type: "code", state,
    scope: SCOPES[opts.provider][opts.purpose].join(" "), code_challenge: challenge, code_challenge_method: "S256",
  });
  if (opts.provider === "GOOGLE") {
    params.set("access_type", "offline");
    params.set("include_granted_scopes", "true"); // incremental auth keeps read access when adding send
    params.set("prompt", "consent");
  } else {
    params.set("response_mode", "query");
    params.set("prompt", "select_account");
  }
  if (opts.loginHint) params.set("login_hint", opts.loginHint);
  const base = opts.provider === "GOOGLE" ? ENDPOINTS.GOOGLE.auth : ENDPOINTS.MICROSOFT.auth();
  return `${base}?${params}`;
}

/** Validates and consumes state. Throws unless it was issued to this exact session. */
export async function consumeState(state: string, provider: OAuthProvider, sessionId: string, userId: string) {
  const row = await prisma.oAuthState.findUnique({ where: { stateHash: sha256(state) } });
  if (row) await prisma.oAuthState.delete({ where: { id: row.id } }); // single use, even on failure
  if (!row || row.provider !== provider || row.expiresAt < new Date()) throw new HttpError(400, "This connection link has expired or was already used. Start again from Integrations.", "oauth_state_invalid");
  if (row.userId !== userId || row.sessionId !== sessionId) throw new HttpError(400, "This connection was started in a different session. Start again from Integrations.", "oauth_state_mismatch");
  return { ...row, codeVerifier: decrypt(row.codeVerifierEnc) };
}

interface TokenResponse { access_token: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; error?: string }

export async function exchangeCode(provider: OAuthProvider, code: string, codeVerifier: string, purpose: Purpose): Promise<TokenResponse> {
  const { id, secret } = appCredentials(provider);
  const body = new URLSearchParams({ client_id: id, client_secret: secret, code, code_verifier: codeVerifier, grant_type: "authorization_code", redirect_uri: redirectUri(provider) });
  if (provider === "MICROSOFT") body.set("scope", SCOPES.MICROSOFT[purpose].join(" "));
  const url = provider === "GOOGLE" ? ENDPOINTS.GOOGLE.token : ENDPOINTS.MICROSOFT.token();
  return providerFetch<TokenResponse>(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
}

/** Returns the account's mailbox address using the fresh access token. */
export async function fetchMailboxAddress(provider: OAuthProvider, accessToken: string): Promise<string> {
  if (provider === "GOOGLE") {
    const r = await providerFetch<{ emailAddress: string }>("https://gmail.googleapis.com/gmail/v1/users/me/profile", { token: accessToken });
    return r.emailAddress.toLowerCase();
  }
  const r = await providerFetch<{ mail?: string; userPrincipalName?: string }>("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", { token: accessToken });
  return (r.mail ?? r.userPrincipalName ?? "").toLowerCase();
}

export const scopesGrantSend = (provider: IntegrationProvider, scopes: string) => {
  const s = scopes.split(/\s+/);
  if (provider === "GOOGLE") return s.includes("https://www.googleapis.com/auth/gmail.compose");
  if (provider === "MICROSOFT") return s.some((x) => /Mail\.Send$/i.test(x)) && s.some((x) => /Mail\.ReadWrite$/i.test(x));
  return provider === "DEMO";
};

export const scopesGrantCalendar = (provider: IntegrationProvider, scopes: string) => {
  const s = scopes.split(/\s+/);
  if (provider === "GOOGLE") return s.some((x) => /\/auth\/calendar(\.events)?(\.readonly)?$/.test(x));
  if (provider === "MICROSOFT") return s.some((x) => /Calendars\.Read(Write)?$/i.test(x));
  return false;
};

/** Returns a valid access token, refreshing (and re-encrypting) when needed. */
export async function getAccessToken(integration: Integration): Promise<string> {
  if (integration.provider === "DEMO") return "demo";
  const cred = await prisma.oAuthCredential.findUnique({ where: { integrationId: integration.id } });
  if (!cred) throw new HttpError(409, "This account needs to be reconnected.", "needs_reauth");
  if (!cred.expiresAt || cred.expiresAt.getTime() - 60_000 > Date.now()) return decrypt(cred.accessTokenEnc);
  if (!cred.refreshTokenEnc) return markReauth(integration, "No refresh token");
  const provider = integration.provider as OAuthProvider;
  const { id, secret } = appCredentials(provider);
  const body = new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "refresh_token", refresh_token: decrypt(cred.refreshTokenEnc) });
  try {
    const url = provider === "GOOGLE" ? ENDPOINTS.GOOGLE.token : ENDPOINTS.MICROSOFT.token();
    const t = await providerFetch<TokenResponse>(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    await prisma.oAuthCredential.update({
      where: { id: cred.id },
      data: {
        accessTokenEnc: encrypt(t.access_token),
        refreshTokenEnc: t.refresh_token ? encrypt(t.refresh_token) : cred.refreshTokenEnc, // Microsoft rotates refresh tokens
        expiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000),
      },
    });
    return t.access_token;
  } catch (e) {
    if (e instanceof ProviderError && (e.status === 400 || e.status === 401)) return markReauth(integration, e.message);
    throw e;
  }
}

async function markReauth(integration: Integration, reason: string): Promise<never> {
  await prisma.integration.update({ where: { id: integration.id }, data: { status: "NEEDS_REAUTH", lastError: reason.slice(0, 300) } });
  const owners = await prisma.membership.findMany({ where: { businessId: integration.businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
  await notify(owners.map((o) => ({ userId: o.userId, businessId: integration.businessId, type: "INTEGRATION_DISCONNECTED" as const, title: `${integration.displayName ?? "An email account"} needs to be reconnected`, body: "Access expired or was revoked at the provider.", link: "/integrations" })));
  throw new HttpError(409, "This account's access has expired. Reconnect it from Integrations.", "needs_reauth");
}

/** Best-effort revocation at the provider, then the caller deletes local tokens. */
export async function revokeAtProvider(integration: Integration): Promise<"revoked" | "not_supported" | "failed"> {
  if (integration.provider !== "GOOGLE") return "not_supported"; // Microsoft has no token revocation endpoint for this flow
  const cred = await prisma.oAuthCredential.findUnique({ where: { integrationId: integration.id } });
  if (!cred) return "revoked";
  const token = cred.refreshTokenEnc ? decrypt(cred.refreshTokenEnc) : decrypt(cred.accessTokenEnc);
  try {
    await providerFetch(ENDPOINTS.GOOGLE.revoke, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) });
    return "revoked";
  } catch {
    return "failed";
  }
}
