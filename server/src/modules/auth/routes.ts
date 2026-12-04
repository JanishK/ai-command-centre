import { Router } from "express";
import { z } from "zod";
import QRCode from "qrcode";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { badRequest, HttpError, unauthorized } from "../../lib/errors.js";
import { dummyVerify, hashPassword, passwordProblems, verifyPassword } from "../../lib/password.js";
import { decrypt, encrypt } from "../../lib/crypto.js";
import { generateSecret, otpauthUrl, verifyTotp } from "../../lib/totp.js";
import { audit } from "../../lib/audit.js";
import { clearCookie, createSession, requireAuth, requirePendingMfa } from "../../middleware/session.js";
import { authLimiter, mfaLimiter, registerLimiter } from "../../middleware/rateLimit.js";
import { checkHuman } from "../../lib/botcheck.js";
import { clientIp } from "../../lib/audit.js";
import { env } from "../../config/env.js";
import {
  consumeRecoveryCode, detectSuspicious, issueRecoveryCodes, logLogin, publicUser, recordFailedLogin,
} from "./service.js";

export const authRouter = Router();

const email = z.string().trim().toLowerCase().email().max(254);
const code = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code");

// ── Register ───────────────────────────────────────────
// Public settings the sign-in pages need (no secrets).
authRouter.get("/config", (_req, res) => {
  res.json({ turnstileSiteKey: env.TURNSTILE_SECRET_KEY ? env.TURNSTILE_SITE_KEY || null : null });
});

authRouter.post("/register", registerLimiter, authLimiter, async (req, res) => {
  await checkHuman(req.body, clientIp(req));
  const body = parse(z.object({ name: z.string().trim().min(1).max(100), email, password: z.string() }), req.body);
  const problems = passwordProblems(body.password, body.email, body.name);
  if (problems.length) throw badRequest("Password doesn't meet the policy", problems.map((message) => ({ field: "password", message })));
  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) throw badRequest("An account with this email already exists");
  const user = await prisma.user.create({
    data: { name: body.name, email: body.email, passwordHash: await hashPassword(body.password) },
  });
  await createSession(req, res, user.id, true);
  await logLogin(req, user.email, true, "registered", user.id);
  await audit(req, "auth.register", { userId: user.id });
  res.status(201).json({ user: publicUser(user) });
});

// ── Login (step 1: password) ────────────────────────────
authRouter.post("/login", authLimiter, async (req, res) => {
  await checkHuman(req.body, clientIp(req));
  const body = parse(z.object({ email, password: z.string().min(1).max(128) }), req.body);
  const generic = unauthorized("Email or password is incorrect");
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  if (!user) {
    await dummyVerify(body.password);
    await logLogin(req, body.email, false, "unknown_email");
    throw generic;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await logLogin(req, user.email, false, "locked", user.id);
    throw new HttpError(423, "Too many failed attempts. This account is locked for a few minutes.", "locked");
  }
  if (!(await verifyPassword(user.passwordHash, body.password))) {
    await recordFailedLogin(user);
    await logLogin(req, user.email, false, "bad_password", user.id);
    throw generic;
  }
  if (user.mfaEnabled) {
    // The failure counter is only reset once the second factor succeeds, so
    // re-entering a known password can't be used to reset the lockout on code guessing.
    await createSession(req, res, user.id, false);
    await logLogin(req, user.email, true, "password_ok_mfa_pending", user.id);
    return res.json({ mfaRequired: true, passkeyAvailable: (await prisma.passkey.count({ where: { userId: user.id } })) > 0 });
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  const suspicious = await detectSuspicious(req, user);
  await createSession(req, res, user.id, true);
  await logLogin(req, user.email, true, "ok", user.id, suspicious);
  await audit(req, "auth.login", { userId: user.id });
  res.json({ user: publicUser(user) });
});

// ── Login (step 2: TOTP or recovery code) ───────────────
authRouter.post("/mfa/verify", mfaLimiter, requirePendingMfa, async (req, res) => {
  const body = parse(z.union([z.object({ code }), z.object({ recoveryCode: z.string().trim().min(8).max(20) })]), req.body);
  const { user, session } = req.auth!;
  let ok = false;
  let method = "totp";
  if ("code" in body) {
    ok = !!user.mfaSecretEnc && verifyTotp(decrypt(user.mfaSecretEnc), body.code);
  } else {
    method = "recovery_code";
    ok = await consumeRecoveryCode(user.id, body.recoveryCode);
  }
  if (!ok) {
    await recordFailedLogin(user);
    await logLogin(req, user.email, false, "mfa_failed", user.id);
    throw unauthorized("That code didn't work");
  }
  // Rotate: revoke the pending session and issue a fresh one (prevents session fixation).
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  const suspicious = await detectSuspicious(req, user);
  await createSession(req, res, user.id, true);
  await logLogin(req, user.email, true, `ok_${method}`, user.id, suspicious);
  await audit(req, "auth.login", { userId: user.id, metadata: { mfa: method } });
  res.json({ user: publicUser(user) });
});

authRouter.post("/logout", async (req, res) => {
  if (req.auth) {
    await prisma.session.update({ where: { id: req.auth.session.id }, data: { revokedAt: new Date() } });
    await audit(req, "auth.logout");
  }
  clearCookie(res);
  res.json({ ok: true });
});

authRouter.get("/me", async (req, res) => {
  if (!req.auth) return res.json({ user: null });
  if (!req.auth.session.mfaVerified) return res.json({ user: null, mfaRequired: true, passkeyAvailable: (await prisma.passkey.count({ where: { userId: req.auth.user.id } })) > 0 });
  res.json({ user: publicUser(req.auth.user) });
});

// ── MFA management (authenticated) ──────────────────────
async function requirePassword(userHash: string, password: unknown) {
  if (typeof password !== "string" || !(await verifyPassword(userHash, password))) throw unauthorized("Password is incorrect");
}

authRouter.post("/mfa/setup", requireAuth, mfaLimiter, async (req, res) => {
  const user = req.auth!.user;
  if (user.mfaEnabled) throw badRequest("Two-factor authentication is already on");
  await requirePassword(user.passwordHash, req.body?.password);
  const secret = generateSecret();
  await prisma.user.update({ where: { id: user.id }, data: { mfaSecretEnc: encrypt(secret) } });
  const url = otpauthUrl(secret, user.email);
  res.json({ secret, otpauthUrl: url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 220 }) });
});

authRouter.post("/mfa/enable", requireAuth, mfaLimiter, async (req, res) => {
  const body = parse(z.object({ code }), req.body);
  const user = req.auth!.user;
  if (user.mfaEnabled) throw badRequest("Two-factor authentication is already on");
  if (!user.mfaSecretEnc) throw badRequest("Start setup first");
  if (!verifyTotp(decrypt(user.mfaSecretEnc), body.code)) throw badRequest("That code didn't match. Check your authenticator app's clock and try again.");
  await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true, mfaEnabledAt: new Date() } });
  // Sign out every other session so they must re-authenticate with the second factor.
  await prisma.session.updateMany({ where: { userId: user.id, id: { not: req.auth!.session.id }, revokedAt: null }, data: { revokedAt: new Date() } });
  const recoveryCodes = await issueRecoveryCodes(user.id);
  await audit(req, "mfa.enable");
  res.json({ recoveryCodes });
});

authRouter.post("/mfa/disable", requireAuth, mfaLimiter, async (req, res) => {
  const body = parse(z.object({ password: z.string(), code }), req.body);
  const user = req.auth!.user;
  if (!user.mfaEnabled || !user.mfaSecretEnc) throw badRequest("Two-factor authentication is not on");
  await requirePassword(user.passwordHash, body.password);
  if (!verifyTotp(decrypt(user.mfaSecretEnc), body.code)) throw unauthorized("That code didn't work");
  await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaEnabledAt: null } });
  await prisma.recoveryCode.deleteMany({ where: { userId: user.id } });
  await prisma.passkey.deleteMany({ where: { userId: user.id } }); // passkeys are a second factor on top of 2FA
  await audit(req, "mfa.disable");
  res.json({ ok: true });
});

authRouter.post("/mfa/recovery-codes", requireAuth, mfaLimiter, async (req, res) => {
  const body = parse(z.object({ password: z.string(), code }), req.body);
  const user = req.auth!.user;
  if (!user.mfaEnabled || !user.mfaSecretEnc) throw badRequest("Turn on two-factor authentication first");
  await requirePassword(user.passwordHash, body.password);
  if (!verifyTotp(decrypt(user.mfaSecretEnc), body.code)) throw unauthorized("That code didn't work");
  const recoveryCodes = await issueRecoveryCodes(user.id);
  await audit(req, "mfa.recovery_codes_regenerated");
  res.json({ recoveryCodes });
});

// ── Password change ─────────────────────────────────────
authRouter.post("/password", requireAuth, authLimiter, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string() }), req.body);
  const user = req.auth!.user;
  await requirePassword(user.passwordHash, body.currentPassword);
  const problems = passwordProblems(body.newPassword, user.email, user.name);
  if (problems.length) throw badRequest("Password doesn't meet the policy", problems.map((message) => ({ field: "newPassword", message })));
  // passwordChangedAt invalidates every existing session (see loadSession); issue a fresh one.
  const changedAt = new Date();
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword), passwordChangedAt: changedAt } });
  await new Promise((r) => setTimeout(r, 5)); // ensure the new session is strictly newer
  await createSession(req, res, user.id, true);
  await audit(req, "auth.password_changed");
  res.json({ ok: true });
});
