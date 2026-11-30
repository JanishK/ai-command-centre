import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { requireRoleFor } from "../email/access.js";
import { getNumberInfo, windowOpen, WINDOW_MS } from "./cloud.js";
import { analyseConversation, draftWhatsAppReply } from "./ai.js";
import { waEffective } from "./send.js";

export const whatsappRouter = Router();

async function convoFor(userId: string, id: string, min: "VIEWER" | "MEMBER" = "VIEWER") {
  const c = await prisma.whatsAppConversation.findUnique({ where: { id }, select: { id: true, businessId: true } });
  if (!c) throw notFound("Conversation not found");
  await requireRoleFor(userId, c.businessId, min);
  return c;
}

const windowInfo = (lastInboundAt: Date | null) => ({ open: windowOpen(lastInboundAt), closesAt: lastInboundAt ? new Date(lastInboundAt.getTime() + WINDOW_MS) : null });

// ── Numbers ─────────────────────────────────────────────
whatsappRouter.get("/whatsapp/numbers", async (req, res) => {
  const ids = await scopedBusinessIds(req.auth!.user.id);
  const numbers = await prisma.whatsAppNumber.findMany({
    where: { businessId: { in: ids } }, orderBy: { createdAt: "asc" },
    select: { id: true, phoneNumberId: true, displayPhone: true, verifiedName: true, isDemo: true, businessId: true, business: { select: { name: true, brandColor: true, isDemo: true } }, integration: { select: { status: true } }, _count: { select: { conversations: { where: { unreadCount: { gt: 0 } } } } } },
  });
  res.json({ numbers });
});

// Connect a number to a business. The server checks with Meta that the
// configured token really can use this number before saving anything.
whatsappRouter.post("/businesses/:businessId/whatsapp/numbers", requireBusinessRole("ADMIN"), async (req, res) => {
  const { phoneNumberId } = parse(z.object({ phoneNumberId: z.string().trim().min(5).max(30) }), req.body);
  const existing = await prisma.whatsAppNumber.findUnique({ where: { phoneNumberId } });
  if (existing) throw new HttpError(409, existing.businessId === req.membership!.businessId ? "This number is already connected." : "This number is connected to another business.", "already_connected");
  const info = await getNumberInfo(phoneNumberId);
  const businessId = req.membership!.businessId;
  const integration = await prisma.integration.create({ data: { businessId, provider: "WHATSAPP", status: "CONNECTED", scopes: "whatsapp_business_messaging", externalAccountId: phoneNumberId, displayName: info.verified_name ?? info.display_phone_number ?? phoneNumberId, connectedAt: new Date(), connectedById: req.auth!.user.id } });
  const number = await prisma.whatsAppNumber.create({ data: { businessId, integrationId: integration.id, phoneNumberId, displayPhone: info.display_phone_number ?? null, verifiedName: info.verified_name ?? null } });
  await audit(req, "whatsapp.connect", { businessId, targetType: "whatsapp_number", targetId: number.id, metadata: { phoneNumberId, displayPhone: info.display_phone_number ?? null } });
  res.status(201).json({ number });
});

// Disconnect: stops routing webhooks to this business and deletes its WhatsApp conversations here.
whatsappRouter.delete("/whatsapp/numbers/:id", async (req, res) => {
  const n = await prisma.whatsAppNumber.findUnique({ where: { id: String(req.params.id) } });
  if (!n) throw notFound("Number not found");
  await requireRoleFor(req.auth!.user.id, n.businessId, "ADMIN");
  await prisma.$transaction([
    prisma.pendingApproval.deleteMany({ where: { businessId: n.businessId, action: "SEND_WHATSAPP", status: "PENDING", waConversationId: { in: (await prisma.whatsAppConversation.findMany({ where: { numberId: n.id }, select: { id: true } })).map((c) => c.id) } } }),
    prisma.integration.delete({ where: { id: n.integrationId } }), // cascades to the number and its conversations
  ]);
  await audit(req, "whatsapp.disconnect", { businessId: n.businessId, targetType: "whatsapp_number", targetId: n.id, metadata: { phoneNumberId: n.phoneNumberId } });
  res.json({ ok: true });
});

// ── Conversations ───────────────────────────────────────
whatsappRouter.get("/whatsapp/conversations", async (req, res) => {
  const q = parse(z.object({ businessId: z.string().optional(), numberId: z.string().optional(), filter: z.enum(["all", "unread", "needs_reply", "urgent"]).default("all"), q: z.string().trim().max(200).optional() }), req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  const where: Prisma.WhatsAppConversationWhereInput = { businessId: { in: ids } };
  if (q.numberId) where.numberId = q.numberId;
  if (q.filter === "unread") where.unreadCount = { gt: 0 };
  if (q.filter === "needs_reply") where.needsReply = true;
  if (q.filter === "urgent") where.isUrgent = true;
  if (q.q) where.OR = [{ contactName: { contains: q.q, mode: "insensitive" } }, { waContactId: { contains: q.q.replace(/\D/g, "") || q.q } }, { messages: { some: { bodyText: { contains: q.q, mode: "insensitive" } } } }];
  const rows = await prisma.whatsAppConversation.findMany({
    where, orderBy: { lastMessageAt: "desc" }, take: 100,
    include: { business: { select: { name: true, brandColor: true, isDemo: true } }, number: { select: { displayPhone: true, isDemo: true } }, messages: { orderBy: { sentAt: "desc" }, take: 1, select: { bodyText: true, direction: true } } },
  });
  res.json({
    conversations: rows.map(({ messages, aiAnalysis: _a, ...c }) => ({ ...c, lastMessage: messages[0] ?? null, window: windowInfo(c.lastInboundAt) })),
  });
});

whatsappRouter.get("/whatsapp/conversations/:id", async (req, res) => {
  const { id } = await convoFor(req.auth!.user.id, String(req.params.id));
  const c = await prisma.whatsAppConversation.update({
    where: { id }, data: { unreadCount: 0 },
    include: { business: { select: { name: true, brandColor: true, isDemo: true } }, number: { select: { displayPhone: true, verifiedName: true, isDemo: true } }, messages: { orderBy: { sentAt: "asc" }, take: 200 } },
  });
  const approvals = await prisma.pendingApproval.findMany({ where: { waConversationId: id, action: "SEND_WHATSAPP" }, orderBy: { createdAt: "desc" }, take: 10, include: { aiResponse: { select: { model: true, createdAt: true } } } });
  res.json({
    conversation: { ...c, window: windowInfo(c.lastInboundAt) },
    approvals: approvals.map((a) => { let effective = null; try { effective = waEffective(a); } catch { /* invalid */ } return { ...a, effective }; }),
  });
});

whatsappRouter.patch("/whatsapp/conversations/:id", async (req, res) => {
  const { id } = await convoFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  const data = parse(z.object({ needsReply: z.boolean().optional(), isUrgent: z.boolean().optional(), unread: z.boolean().optional() }), req.body);
  const c = await prisma.whatsAppConversation.update({ where: { id }, data: { needsReply: data.needsReply, isUrgent: data.isUrgent, ...(data.unread !== undefined ? { unreadCount: data.unread ? 1 : 0 } : {}) } });
  res.json({ conversation: c });
});

whatsappRouter.post("/whatsapp/conversations/:id/analyse", aiLimiter, async (req, res) => {
  const { id } = await convoFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  const c = await analyseConversation(id, req.auth!.user.id);
  res.json({ analysis: c.aiAnalysis });
});

whatsappRouter.post("/whatsapp/conversations/:id/draft", aiLimiter, async (req, res) => {
  const { id } = await convoFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  const { instructions } = parse(z.object({ instructions: z.string().max(2000).optional() }), req.body ?? {});
  const approval = await draftWhatsAppReply(id, req.auth!.user.id, instructions);
  res.status(201).json({ approval });
});

// The owner can also write a reply themselves; it still goes through the same approval + send path.
whatsappRouter.post("/whatsapp/conversations/:id/reply", async (req, res) => {
  const { id } = await convoFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  const { body } = parse(z.object({ body: z.string().trim().min(1).max(4096) }), req.body);
  const c = await prisma.whatsAppConversation.findUniqueOrThrow({ where: { id } });
  const approval = await prisma.pendingApproval.create({ data: { businessId: c.businessId, action: "SEND_WHATSAPP", waConversationId: id, payload: { waConversationId: id, to: c.waContactId, body } } });
  res.status(201).json({ approval });
});

whatsappRouter.post("/whatsapp/conversations/:id/tasks", async (req, res) => {
  const c = await convoFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  const { title, dueAt } = parse(z.object({ title: z.string().trim().min(1).max(200), dueAt: z.coerce.date().optional() }), req.body);
  const task = await prisma.task.create({ data: { businessId: c.businessId, title, dueAt, source: "WHATSAPP", sourceRef: c.id, createdById: req.auth!.user.id } });
  res.status(201).json({ task });
});
