import { Router } from "express";
import { z } from "zod";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { badRequest, notFound, unauthorized } from "../../lib/errors.js";
import { verifyPassword } from "../../lib/password.js";
import { createSession, requireAuth, requirePendingMfa } from "../../middleware/session.js";
import { mfaLimiter } from "../../middleware/rateLimit.js";
import { detectSuspicious, logLogin, publicUser, recordFailedLogin } from "./service.js";

// Passkeys (WebAuthn) as a phishing-resistant second factor. They can be added
// once authenticator-app 2FA is on, and then used instead of a 6-digit code.
// Challenges are random, stored on the session, single use and expire in 5 minutes.
export const passkeysRouter = Router();

const rpID = () => new URL(env.APP_ORIGIN).hostname;
const CHALLENGE_TTL = 5 * 60_000;

async function takeChallenge(sessionId: string) {
  const s = await prisma.session.findUniqueOrThrow({ where: { id: sessionId }, select: { webauthnChallenge: true, webauthnChallengeAt: true } });
  await prisma.session.update({ where: { id: sessionId }, data: { webauthnChallenge: null, webauthnChallengeAt: null } });
  if (!s.webauthnChallenge || !s.webauthnChallengeAt || Date.now() - s.webauthnChallengeAt.getTime() > CHALLENGE_TTL) throw badRequest("The passkey request expired. Try again.");
  return s.webauthnChallenge;
}
const saveChallenge = (sessionId: string, challenge: string) => prisma.session.update({ where: { id: sessionId }, data: { webauthnChallenge: challenge, webauthnChallengeAt: new Date() } });

// ── Manage passkeys (signed in) ─────────────────────────
passkeysRouter.get("/passkeys", requireAuth, async (req, res) => {
  const passkeys = await prisma.passkey.findMany({ where: { userId: req.auth!.user.id }, orderBy: { createdAt: "asc" }, select: { id: true, label: true, createdAt: true, lastUsedAt: true } });
  res.json({ passkeys });
});

passkeysRouter.post("/passkeys/register/options", requireAuth, mfaLimiter, async (req, res) => {
  const user = req.auth!.user;
  if (!user.mfaEnabled) throw badRequest("Turn on two-factor authentication with an authenticator app first.");
  const { password } = parse(z.object({ password: z.string() }), req.body);
  if (!(await verifyPassword(user.passwordHash, password))) throw unauthorized("Password is incorrect");
  const existing = await prisma.passkey.findMany({ where: { userId: user.id }, select: { credentialId: true, transports: true } });
  if (existing.length >= 10) throw badRequest("You can register up to 10 passkeys.");
  const options = await generateRegistrationOptions({
    rpName: "Command Centre", rpID: rpID(), userName: user.email, userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id), attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports?.split(",") })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });
  await saveChallenge(req.auth!.session.id, options.challenge);
  res.json({ options });
});

passkeysRouter.post("/passkeys/register/verify", requireAuth, mfaLimiter, async (req, res) => {
  const body = parse(z.object({ response: z.record(z.string(), z.unknown()), label: z.string().trim().max(60).optional() }), req.body);
  const user = req.auth!.user;
  const expectedChallenge = await takeChallenge(req.auth!.session.id);
  let v;
  try {
    v = await verifyRegistrationResponse({ response: body.response as unknown as RegistrationResponseJSON, expectedChallenge, expectedOrigin: env.APP_ORIGIN, expectedRPID: rpID(), requireUserVerification: false });
  } catch (e) {
    throw badRequest(`The passkey couldn't be verified: ${e instanceof Error ? e.message.slice(0, 150) : "unknown error"}`);
  }
  if (!v.verified) throw badRequest("The passkey couldn't be verified.");
  const { credential } = v.registrationInfo;
  if (await prisma.passkey.findUnique({ where: { credentialId: credential.id } })) throw badRequest("This passkey is already registered.");
  const pk = await prisma.passkey.create({
    data: { userId: user.id, credentialId: credential.id, publicKey: Buffer.from(credential.publicKey), counter: credential.counter, transports: credential.transports?.join(",") ?? null, label: body.label || "Passkey" },
    select: { id: true, label: true, createdAt: true, lastUsedAt: true },
  });
  await audit(req, "passkey.add", { targetType: "passkey", targetId: pk.id });
  res.status(201).json({ passkey: pk });
});

passkeysRouter.delete("/passkeys/:id", requireAuth, mfaLimiter, async (req, res) => {
  const user = req.auth!.user;
  const { password } = parse(z.object({ password: z.string() }), req.body ?? {});
  if (!(await verifyPassword(user.passwordHash, password))) throw unauthorized("Password is incorrect");
  const { count } = await prisma.passkey.deleteMany({ where: { id: String(req.params.id), userId: user.id } });
  if (!count) throw notFound("Passkey not found");
  await audit(req, "passkey.remove", { targetType: "passkey", targetId: String(req.params.id) });
  res.json({ ok: true });
});

// ── Second step of sign-in with a passkey ───────────────
passkeysRouter.post("/mfa/passkey/options", mfaLimiter, requirePendingMfa, async (req, res) => {
  const keys = await prisma.passkey.findMany({ where: { userId: req.auth!.user.id }, select: { credentialId: true, transports: true } });
  if (!keys.length) throw badRequest("No passkeys are registered for this account. Use your authenticator app.");
  const options = await generateAuthenticationOptions({ rpID: rpID(), userVerification: "preferred", allowCredentials: keys.map((k) => ({ id: k.credentialId, transports: k.transports?.split(",") })) });
  await saveChallenge(req.auth!.session.id, options.challenge);
  res.json({ options });
});

passkeysRouter.post("/mfa/passkey/verify", mfaLimiter, requirePendingMfa, async (req, res) => {
  const body = parse(z.object({ response: z.object({ id: z.string().max(1024) }).passthrough() }), req.body);
  const { user, session } = req.auth!;
  const expectedChallenge = await takeChallenge(session.id);
  const fail = async () => {
    await recordFailedLogin(user);
    await logLogin(req, user.email, false, "passkey_failed", user.id);
    return unauthorized("That passkey didn't work");
  };
  const pk = await prisma.passkey.findUnique({ where: { credentialId: body.response.id } });
  if (!pk || pk.userId !== user.id) throw await fail();
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response: body.response as unknown as AuthenticationResponseJSON, expectedChallenge, expectedOrigin: env.APP_ORIGIN, expectedRPID: rpID(), requireUserVerification: false,
      credential: { id: pk.credentialId, publicKey: new Uint8Array(pk.publicKey), counter: pk.counter, transports: pk.transports?.split(",") as never },
    });
  } catch { throw await fail(); }
  if (!v.verified) throw await fail();
  await prisma.passkey.update({ where: { id: pk.id }, data: { counter: v.authenticationInfo.newCounter, lastUsedAt: new Date() } });
  // Same rotation as the TOTP path: the pending session is replaced by a fresh, verified one.
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  const suspicious = await detectSuspicious(req, user);
  await createSession(req, res, user.id, true);
  await logLogin(req, user.email, true, "ok_passkey", user.id, suspicious);
  await audit(req, "auth.login", { userId: user.id, metadata: { mfa: "passkey" } });
  res.json({ user: publicUser(user) });
});
