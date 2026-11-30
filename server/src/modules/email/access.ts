import type { Role } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { forbidden, notFound } from "../../lib/errors.js";
import { hasRole } from "../../middleware/businessAccess.js";

/** Tenant check for records addressed by their own id (thread, account, approval). */
export async function requireRoleFor(userId: string, businessId: string, min: Role) {
  const m = await prisma.membership.findUnique({ where: { userId_businessId: { userId, businessId } }, include: { business: { select: { archivedAt: true } } } });
  if (!m || m.business.archivedAt) throw notFound();
  if (!hasRole(m.role, min)) throw forbidden();
  return m;
}

export async function threadFor(userId: string, threadId: string, min: Role = "VIEWER") {
  const t = await prisma.emailThread.findUnique({ where: { id: threadId }, select: { id: true, businessId: true } });
  if (!t) throw notFound("Email not found");
  await requireRoleFor(userId, t.businessId, min);
  return t;
}

export async function accountFor(userId: string, accountId: string, min: Role = "VIEWER") {
  const a = await prisma.emailAccount.findUnique({ where: { id: accountId }, include: { integration: true } });
  if (!a) throw notFound("Account not found");
  await requireRoleFor(userId, a.businessId, min);
  return a;
}
