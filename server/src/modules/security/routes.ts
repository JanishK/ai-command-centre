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
import { purgeFiles } from "../documents/service.js";
import { ALWAYS_ON } from "../../lib/notify.js";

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

// UK GDPR Art. 15/20: export of the account's personal data. Business records
// (transactions, emails and so on) belong to the business and are exported by
// its owners; this covers what is about, or was written by, this person.
securityRouter.get("/export", async (req, res) => {
  const userId = req.auth!.user.id;
  // Conversations about a business this person has since left stay out: that business's data is no longer theirs to take.
  const memberOf = (await prisma.membership.findMany({ where: { userId }, select: { businessId: true } })).map((m) => m.businessId);
  const [user, memberships, sessions, loginEvents, passkeys, notifications, notificationPreferences, auditLogs, aiConversations, aiActivity, tasks, approvalsDecided, documentsUploaded] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, name: true, mfaEnabled: true, mfaEnabledAt: true, passwordChangedAt: true, createdAt: true } }),
    prisma.membership.findMany({ where: { userId }, select: { role: true, createdAt: true, business: { select: { id: true, name: true } } } }),
    prisma.session.findMany({ where: { userId }, select: { deviceLabel: true, ipAddress: true, userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true } }),
    prisma.loginEvent.findMany({ where: { userId }, select: { success: true, reason: true, ipAddress: true, userAgent: true, suspicious: true, createdAt: true } }),
    prisma.passkey.findMany({ where: { userId }, select: { label: true, createdAt: true, lastUsedAt: true } }),
    prisma.notification.findMany({ where: { userId }, select: { type: true, title: true, body: true, link: true, readAt: true, createdAt: true } }),
    prisma.notificationPreference.findMany({ where: { userId }, select: { type: true, inApp: true } }),
    prisma.auditLog.findMany({ where: { userId }, select: { action: true, targetType: true, targetId: true, businessId: true, ipAddress: true, createdAt: true } }),
    prisma.aiConversation.findMany({ where: { userId, OR: [{ businessId: null }, { businessId: { in: memberOf } }] }, select: { title: true, businessId: true, createdAt: true, messages: { select: { role: true, text: true, createdAt: true }, orderBy: { createdAt: "asc" } } } }),
    prisma.aiActivityLog.findMany({ where: { userId }, select: { operation: true, model: true, businessId: true, success: true, blockedReason: true, createdAt: true } }),
    prisma.task.findMany({ where: { OR: [{ assigneeId: userId }, { createdById: userId }] }, select: { title: true, description: true, status: true, priority: true, dueAt: true, businessId: true, createdAt: true } }),
    prisma.pendingApproval.findMany({ where: { decidedById: userId }, select: { action: true, status: true, decidedAt: true, businessId: true } }),
    prisma.document.findMany({ where: { uploadedById: userId }, select: { title: true, originalName: true, kind: true, sizeBytes: true, businessId: true, createdAt: true, deletedAt: true } }),
  ]);
  await audit(req, "account.export");
  res.setHeader("Content-Disposition", `attachment; filename="command-centre-export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ exportedAt: new Date(), user, memberships, sessions, loginEvents, passkeys, notifications, notificationPreferences, auditLogs, aiConversations, aiActivity, tasks, approvalsDecided, documentsUploaded });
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
  if (soleOwned.length) await purgeFiles({ businessId: { in: soleOwned } }); // encrypted files aren't covered by the database cascade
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


// Notification preferences: per-type in-app on/off. Security alerts stay on.
const NOTIFICATION_TYPES = ["IMPORTANT_EMAIL", "URGENT_WHATSAPP", "INVOICE_OVERDUE", "UPCOMING_PAYMENT", "UNUSUAL_TRANSACTION", "DEADLINE", "APPROVAL_WAITING", "INTEGRATION_DISCONNECTED", "SUSPICIOUS_LOGIN", "SYSTEM"] as const;

securityRouter.get("/notification-preferences", async (req, res) => {
  const rows = await prisma.notificationPreference.findMany({ where: { userId: req.auth!.user.id } });
  const byType = new Map(rows.map((r) => [r.type, r.inApp]));
  res.json({ preferences: NOTIFICATION_TYPES.map((type) => ({ type, inApp: ALWAYS_ON.includes(type) ? true : byType.get(type) ?? true, locked: ALWAYS_ON.includes(type) })) });
});

securityRouter.put("/notification-preferences", async (req, res) => {
  const { preferences } = parse(z.object({ preferences: z.array(z.object({ type: z.enum(NOTIFICATION_TYPES), inApp: z.boolean() })).max(NOTIFICATION_TYPES.length) }), req.body);
  const userId = req.auth!.user.id;
  const editable = preferences.filter((p) => !ALWAYS_ON.includes(p.type));
  await prisma.$transaction(editable.map((p) => prisma.notificationPreference.upsert({ where: { userId_type: { userId, type: p.type } }, create: { userId, type: p.type, inApp: p.inApp }, update: { inApp: p.inApp } })));
  await audit(req, "notifications.preferences_update", { metadata: { off: editable.filter((p) => !p.inApp).map((p) => p.type) } });
  res.json({ ok: true });
});
