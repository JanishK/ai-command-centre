import { Router } from "express";
import { purgeFiles } from "../documents/service.js";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { parse, parsePatch } from "../../lib/validate.js";
import { badRequest } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";

export const businessesRouter = Router();

const optionalText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

const businessInput = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  legalName: optionalText(160),
  registrationNumber: optionalText(32),
  vatNumber: optionalText(32),
  industry: optionalText(80),
  country: z.string().trim().length(2).toUpperCase().default("GB"),
  currency: z.string().trim().length(3).toUpperCase().default("GBP"),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6366f1"),
  contactEmail: z.string().trim().email().max(254).optional().nullable().or(z.literal("")).transform((v) => v || null),
  contactPhone: optionalText(40),
  website: z.string().trim().url().max(300).optional().nullable().or(z.literal("")).transform((v) => v || null),
  addressLine1: optionalText(160),
  addressLine2: optionalText(160),
  city: optionalText(80),
  postcode: optionalText(16),
  financialYearStartMonth: z.coerce.number().int().min(1).max(12).default(4),
  notes: optionalText(5000),
  aiAccessEnabled: z.boolean().default(true),
});

const fields = {
  id: true, name: true, legalName: true, registrationNumber: true, vatNumber: true, industry: true, country: true,
  currency: true, brandColor: true, logoUrl: true, contactEmail: true, contactPhone: true, website: true, addressLine1: true,
  addressLine2: true, city: true, postcode: true, financialYearStartMonth: true, notes: true, isDemo: true,
  aiAccessEnabled: true, createdAt: true, updatedAt: true,
} as const;

businessesRouter.get("/", async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.auth!.user.id, business: { archivedAt: null } },
    include: { business: { select: { ...fields, _count: { select: { tasks: { where: { status: { not: "DONE" } } }, memberships: true } } } } },
    orderBy: { business: { name: "asc" } },
  });
  res.json({ businesses: memberships.map((m) => ({ ...m.business, role: m.role })) });
});

businessesRouter.post("/", async (req, res) => {
  const data = parse(businessInput, req.body);
  const business = await prisma.business.create({
    data: { ...data, memberships: { create: { userId: req.auth!.user.id, role: "OWNER" } } },
    select: fields,
  });
  await audit(req, "business.create", { businessId: business.id, targetType: "business", targetId: business.id });
  res.status(201).json({ business: { ...business, role: "OWNER" } });
});

businessesRouter.get("/:businessId", requireBusinessRole("VIEWER"), async (req, res) => {
  const id = req.membership!.businessId;
  const [business, members, openTasks, outstanding] = await Promise.all([
    prisma.business.findUniqueOrThrow({ where: { id }, select: fields }),
    prisma.membership.findMany({ where: { businessId: id }, include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.task.count({ where: { businessId: id, status: { not: "DONE" } } }),
    prisma.invoice.aggregate({ where: { businessId: id, direction: "RECEIVABLE", status: { in: ["SENT", "OVERDUE"] } }, _sum: { amountMinor: true }, _count: true }),
  ]);
  res.json({
    business: { ...business, role: req.membership!.role },
    members: members.map((m) => ({ id: m.id, role: m.role, user: m.user, since: m.createdAt })),
    stats: { openTasks, outstandingInvoices: outstanding._count, outstandingMinor: outstanding._sum.amountMinor ?? 0 },
  });
});

businessesRouter.patch("/:businessId", requireBusinessRole("ADMIN"), async (req, res) => {
  const data = parsePatch(businessInput, req.body);
  const business = await prisma.business.update({ where: { id: req.membership!.businessId }, data, select: fields });
  await audit(req, "business.update", { businessId: business.id, targetType: "business", targetId: business.id, metadata: { fields: Object.keys(data) } });
  res.json({ business: { ...business, role: req.membership!.role } });
});

// Deleting a business is irreversible: owner only, and the exact name must be typed.
businessesRouter.delete("/:businessId", requireBusinessRole("OWNER"), async (req, res) => {
  const { confirmName } = parse(z.object({ confirmName: z.string() }), req.body ?? {});
  const business = req.membership!.business;
  if (confirmName.trim() !== business.name) throw badRequest("Type the business name exactly to confirm");
  await audit(req, "business.delete", { targetType: "business", targetId: business.id, metadata: { name: business.name } });
  await purgeFiles({ businessId: business.id }); // stored documents aren't covered by the database cascade
  await prisma.business.delete({ where: { id: business.id } });
  res.json({ ok: true });
});
