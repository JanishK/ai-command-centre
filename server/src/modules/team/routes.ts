import { Router } from "express";
import { z } from "zod";
import type { Role } from "../../generated/prisma/client.js";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { randomToken, sha256 } from "../../lib/crypto.js";
import { badRequest, forbidden, HttpError, notFound } from "../../lib/errors.js";
import { notify } from "../../lib/notify.js";
import { hasRole, requireBusinessRole } from "../../middleware/businessAccess.js";
import { mfaLimiter } from "../../middleware/rateLimit.js";

// Team members and invitations. There is no outbound email, so an invitation is
// a one-time link the admin shares themselves. The token is random (256 bits),
// only its hash is stored, it expires after 7 days, can be locked to one email
// address, and is accepted by a signed-in account. Nobody can grant a role
// above their own, and only owners can add admins.
export const teamRouter = Router();

const INVITE_DAYS = 7;
const MAX_ACTIVE_INVITES = 20;
const Invitable = z.enum(["ADMIN", "MEMBER", "VIEWER"]);

const canGrant = (actor: Role, role: Role) => actor === "OWNER" || (actor === "ADMIN" && (role === "MEMBER" || role === "VIEWER"));
const activeWhere = () => ({ acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } });

teamRouter.get("/businesses/:businessId/invitations", requireBusinessRole("ADMIN"), async (req, res) => {
  const invitations = await prisma.invitation.findMany({
    where: { businessId: req.membership!.businessId, ...activeWhere() },
    orderBy: { createdAt: "desc" },
    select: { id: true, role: true, email: true, createdAt: true, expiresAt: true },
  });
  res.json({ invitations });
});

teamRouter.post("/businesses/:businessId/invitations", requireBusinessRole("ADMIN"), async (req, res) => {
  const body = parse(z.object({ role: Invitable, email: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(254)]).optional() }), req.body);
  const email = body.email || null;
  const { businessId, role: actor } = req.membership!;
  if (!canGrant(actor, body.role)) throw forbidden("Only an owner can invite admins.");
  if ((await prisma.invitation.count({ where: { businessId, ...activeWhere() } })) >= MAX_ACTIVE_INVITES) throw badRequest(`There are already ${MAX_ACTIVE_INVITES} open invitations. Revoke some first.`);
  const token = randomToken(32);
  const invitation = await prisma.invitation.create({
    data: { businessId, role: body.role, email, tokenHash: sha256(token), createdById: req.auth!.user.id, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) },
    select: { id: true, role: true, email: true, createdAt: true, expiresAt: true },
  });
  await audit(req, "team.invite", { businessId, targetType: "invitation", targetId: invitation.id, metadata: { role: body.role, emailLocked: !!email } });
  // The link is shown once and never stored in a readable form. The token sits in
  // the URL fragment, so it isn't sent to servers or written to access logs.
  res.status(201).json({ invitation, link: `${env.APP_ORIGIN}/invite#${token}` });
});

teamRouter.delete("/businesses/:businessId/invitations/:id", requireBusinessRole("ADMIN"), async (req, res) => {
  const { count } = await prisma.invitation.updateMany({ where: { id: String(req.params.id), businessId: req.membership!.businessId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!count) throw notFound("Invitation not found");
  await audit(req, "team.invite_revoke", { businessId: req.membership!.businessId, targetType: "invitation", targetId: String(req.params.id) });
  res.json({ ok: true });
});

// ── Accepting (any signed-in account) ───────────────────
const TokenBody = z.object({ token: z.string().min(20).max(100) });

async function findValid(token: string) {
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { business: { select: { id: true, name: true, archivedAt: true } } } });
  if (!inv || inv.revokedAt || inv.acceptedAt || inv.expiresAt <= new Date() || inv.business.archivedAt) throw new HttpError(410, "This invitation link is invalid, has expired or was already used. Ask for a new one.", "invite_invalid");
  return inv;
}

teamRouter.post("/invitations/preview", mfaLimiter, async (req, res) => {
  const { token } = parse(TokenBody, req.body);
  const inv = await findValid(token);
  const inviter = inv.createdById ? await prisma.user.findUnique({ where: { id: inv.createdById }, select: { name: true } }) : null;
  const member = await prisma.membership.findUnique({ where: { userId_businessId: { userId: req.auth!.user.id, businessId: inv.businessId } } });
  res.json({
    business: { id: inv.business.id, name: inv.business.name }, role: inv.role, invitedBy: inviter?.name ?? null, expiresAt: inv.expiresAt,
    alreadyMember: !!member, emailMismatch: !!inv.email && inv.email !== req.auth!.user.email,
  });
});

teamRouter.post("/invitations/accept", mfaLimiter, async (req, res) => {
  const { token } = parse(TokenBody, req.body);
  const user = req.auth!.user;
  const inv = await findValid(token);
  if (inv.email && inv.email !== user.email) throw forbidden("This invitation was sent to a different email address. Sign in with that account.");
  if (await prisma.membership.findUnique({ where: { userId_businessId: { userId: user.id, businessId: inv.businessId } } })) throw badRequest("You're already a member of this business.");
  await prisma.$transaction(async (tx) => {
    // Single use even under concurrent requests: only one update can match.
    const { count } = await tx.invitation.updateMany({ where: { id: inv.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date(), acceptedById: user.id } });
    if (!count) throw new HttpError(410, "This invitation was already used.", "invite_invalid");
    await tx.membership.create({ data: { userId: user.id, businessId: inv.businessId, role: inv.role } });
  });
  await audit(req, "team.join", { businessId: inv.businessId, targetType: "invitation", targetId: inv.id, metadata: { role: inv.role } });
  const admins = await prisma.membership.findMany({ where: { businessId: inv.businessId, role: { in: ["OWNER", "ADMIN"] }, userId: { not: user.id } }, select: { userId: true } });
  await notify(admins.map((a) => ({ userId: a.userId, businessId: inv.businessId, type: "SYSTEM" as const, title: `${user.name} joined ${inv.business.name}`, body: `Role: ${inv.role.toLowerCase()}`, link: `/businesses/${inv.businessId}` })));
  res.json({ business: { id: inv.business.id, name: inv.business.name }, role: inv.role });
});

// ── Members ─────────────────────────────────────────────
teamRouter.patch("/businesses/:businessId/members/:membershipId", requireBusinessRole("OWNER"), async (req, res) => {
  const { role } = parse(z.object({ role: Invitable }), req.body);
  const businessId = req.membership!.businessId;
  const target = await prisma.membership.findFirst({ where: { id: String(req.params.membershipId), businessId } });
  if (!target) throw notFound("Member not found");
  if (target.userId === req.auth!.user.id) throw badRequest("You can't change your own role.");
  if (target.role === "OWNER") throw badRequest("Owners can't be changed here.");
  await prisma.membership.update({ where: { id: target.id }, data: { role } });
  await audit(req, "team.role_change", { businessId, targetType: "membership", targetId: target.id, metadata: { from: target.role, to: role } });
  res.json({ ok: true });
});

teamRouter.delete("/businesses/:businessId/members/:membershipId", requireBusinessRole("VIEWER"), async (req, res) => {
  const { businessId, role: actor } = req.membership!;
  const target = await prisma.membership.findFirst({ where: { id: String(req.params.membershipId), businessId } });
  if (!target) throw notFound("Member not found");
  const self = target.userId === req.auth!.user.id;
  if (self) {
    if (target.role === "OWNER" && (await prisma.membership.count({ where: { businessId, role: "OWNER" } })) === 1) throw badRequest("You're the only owner. Delete the business instead.");
  } else if (target.role === "OWNER" || !hasRole(actor, "ADMIN") || (actor === "ADMIN" && target.role === "ADMIN")) {
    // Admins can remove members and viewers; owners can remove anyone who isn't an owner.
    throw forbidden();
  }
  await prisma.membership.delete({ where: { id: target.id } });
  // Every business route re-checks membership on each request, so access ends immediately.
  await audit(req, self ? "team.leave" : "team.remove", { businessId, targetType: "membership", targetId: target.id, metadata: { role: target.role } });
  res.json({ ok: true });
});
