import type { Request } from "express";
import type { User } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { hashPassword, verifyPassword } from "../../lib/password.js";
import { randomToken } from "../../lib/crypto.js";
import { clientIp } from "../../lib/audit.js";
import { describeDevice } from "../../middleware/session.js";
import { notify } from "../../lib/notify.js";

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

export const publicUser = (u: User) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  mfaEnabled: u.mfaEnabled,
  createdAt: u.createdAt,
});

export async function recordFailedLogin(user: User) {
  // Atomic increment, so parallel attempts can't skip past the lock threshold.
  const { failedLoginCount: failed } = await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: { increment: 1 } }, select: { failedLoginCount: true } });
  // lock on every 5th consecutive failure
  if (failed % MAX_FAILED_ATTEMPTS === 0) await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } });
}

/**
 * Heuristic suspicious-login detection: a successful sign-in from an IP + device
 * combination never seen for this user in the last 90 days, when the user has
 * signed in before. Raises an in-app notification. (Phase 7 adds geo-IP and
 * impossible-travel checks.)
 */
export async function detectSuspicious(req: Request, user: User): Promise<boolean> {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const device = describeDevice(req.get("user-agent"));
  const [prior, seen] = await Promise.all([
    prisma.loginEvent.count({ where: { userId: user.id, success: true, createdAt: { gte: since } } }),
    prisma.loginEvent.findFirst({
      where: { userId: user.id, success: true, createdAt: { gte: since }, ipAddress: clientIp(req) },
      select: { userAgent: true },
    }),
  ]);
  if (prior === 0) return false;
  const sameDevice = seen && describeDevice(seen.userAgent ?? undefined) === device;
  if (sameDevice) return false;
  await notify([{
      userId: user.id,
      type: "SUSPICIOUS_LOGIN",
      title: "New sign-in to your account",
      body: `${device} from ${clientIp(req)}. If this wasn't you, sign out all sessions and change your password.`,
      link: "/security",
    }]);
  return true;
}

export async function logLogin(req: Request, email: string, success: boolean, reason: string, userId?: string, suspicious = false) {
  await prisma.loginEvent.create({
    data: { email, success, reason, userId, suspicious, ipAddress: clientIp(req), userAgent: req.get("user-agent")?.slice(0, 300) },
  });
}

/** Generates 10 single-use recovery codes. Returns plaintext ONCE; stores argon2 hashes. */
export async function issueRecoveryCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () => {
    const raw = randomToken(8).replace(/[^A-Za-z0-9]/g, "").toUpperCase().padEnd(10, "X").slice(0, 10);
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  const hashes = await Promise.all(codes.map((c) => hashPassword(c)));
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({ data: hashes.map((codeHash) => ({ userId, codeHash })) }),
  ]);
  return codes;
}

export async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
  const normalised = code.trim().toUpperCase();
  const candidates = await prisma.recoveryCode.findMany({ where: { userId, usedAt: null } });
  for (const c of candidates) {
    if (await verifyPassword(c.codeHash, normalised)) {
      // conditional update guards against a race using the same code twice
      const { count } = await prisma.recoveryCode.updateMany({ where: { id: c.id, usedAt: null }, data: { usedAt: new Date() } });
      return count === 1;
    }
  }
  return false;
}
