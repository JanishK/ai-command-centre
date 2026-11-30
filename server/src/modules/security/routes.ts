import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { notFound, unauthorized } from "../../lib/errors.js";
import { verifyPassword } from "../../lib/password.js";
import { decrypt } from "../../lib/crypto.js";
import { verifyTotp } from "../../lib/totp.js";
import { audit } from "../../lib/audit.js";
import { clearCookie } from "../../middleware/session.js";

export const securityRouter = Router();

// Active sessions / devices
securityRouter.get("/sessions", async (req, res) => {
  const { user, session } = req.auth!;
  const sessions = await prisma.session.findMany({
    where: { userId: user.id, revokedAt: null, mfaVerified: true, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, deviceLabel: true, ipAddress: true, createdAt: true, lastSeenAt: true, expiresAt: true },
  });
  res.json({ sessions: sessions.map((s) => ({ ...s, current: s.id === session.id })) });
});

securityRouter.delete("/sessions/:id", async (req, res) => {
  const { user } = req.auth!;
  const { count } = await prisma.session.updateMany({
    where: { id: req.params.id, userId: user.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!count) throw notFound("Session not found");
  await audit(req, "session.revoke", { targetType: "session", targetId: req.params.id });
  res.json({ ok: true });
});

securityRouter.post("/sessions/revoke-others", async (req, res) => {
  const { user, session } = req.auth!;
  const { count } = await prisma.session.updateMany({
    where: { userId: user.id, id: { not: session.id }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await audit(req, "session.revoke_others", { metadata: { count } });
  res.json({ revoked: count });
});

securityRouter.get("/login-history", async (req, res) => {
  const events = await prisma.loginEvent.findMany({
    where: { userId: req.auth!.user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, success: true, reason: true, ipAddress: true, userAgent: true, suspicious: true, createdAt: true },
  });
  res.json({ events });
});

securityRouter.get("/audit-log", async (req, res) => {
  const userId = req.auth!.user.id;
  const businessIds = (await prisma.membership.findMany({ where: { userId, role: { in: ["OWNER", "ADMIN"] } }, select: { businessId: true } })).map((m) => m.businessId);
  const entries = await prisma.auditLog.findMany({
    where: { OR: [{ userId }, { businessId: { in: businessIds } }] },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, action: true, targetType: true, targetId: true, ipAddress: true, createdAt: true, business: { select: { name: true } } },
  });
  res.json({ entries });
});

// UK GDPR Art. 15/20: export of the account's personal data.
securityRouter.get("/export", async (req, res) => {
  const userId = req.auth!.user.id;
  const [user, memberships, loginEvents, notifications, auditLogs] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, name: true, mfaEnabled: true, createdAt: true } }),
    prisma.membership.findMany({ where: { userId }, include: { business: true } }),
    prisma.loginEvent.findMany({ where: { userId } }),
    prisma.notification.findMany({ where: { userId } }),
    prisma.auditLog.findMany({ where: { userId } }),
  ]);
  await audit(req, "account.export");
  res.setHeader("Content-Disposition", `attachment; filename="command-centre-export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ exportedAt: new Date(), user, memberships, loginEvents, notifications, auditLogs });
});

// UK GDPR Art. 17: account deletion. Requires password (+ TOTP if enabled).
// Businesses where this user is the only owner are deleted with all their data.
securityRouter.post("/delete-account", async (req, res) => {
  const body = parse(z.object({ password: z.string(), code: z.string().optional(), confirm: z.literal("DELETE") }), req.body);
  const user = req.auth!.user;
  if (!(await verifyPassword(user.passwordHash, body.password))) throw unauthorized("Password is incorrect");
  if (user.mfaEnabled) {
    if (!body.code || !user.mfaSecretEnc || !verifyTotp(decrypt(user.mfaSecretEnc), body.code)) throw unauthorized("Two-factor code is incorrect");
  }
  const owned = await prisma.membership.findMany({ where: { userId: user.id, role: "OWNER" }, select: { businessId: true } });
  const soleOwned: string[] = [];
  for (const { businessId } of owned) {
    const owners = await prisma.membership.count({ where: { businessId, role: "OWNER" } });
    if (owners === 1) soleOwned.push(businessId);
  }
  await audit(req, "account.delete", { metadata: { businessesDeleted: soleOwned.length } });
  await prisma.$transaction([
    prisma.business.deleteMany({ where: { id: { in: soleOwned } } }),
    prisma.user.delete({ where: { id: user.id } }),
  ]);
  clearCookie(res);
  res.json({ ok: true });
});

// Notifications
securityRouter.get("/notifications", async (req, res) => {
  const notifications = await prisma.notification.findMany({
    where: { userId: req.auth!.user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { business: { select: { name: true, isDemo: true } } },
  });
  res.json({ notifications });
});

securityRouter.post("/notifications/:id/read", async (req, res) => {
  const { count } = await prisma.notification.updateMany({ where: { id: req.params.id, userId: req.auth!.user.id }, data: { readAt: new Date() } });
  if (!count) throw notFound();
  res.json({ ok: true });
});

securityRouter.post("/notifications/read-all", async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: req.auth!.user.id, readAt: null }, data: { readAt: new Date() } });
  res.json({ ok: true });
});

