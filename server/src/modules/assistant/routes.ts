import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { loadConversation, sendMessage } from "./agent.js";

export const assistantRouter = Router();

assistantRouter.get("/conversations", async (req, res) => {
  const ids = await scopedBusinessIds(req.auth!.user.id);
  const conversations = await prisma.aiConversation.findMany({
    where: { userId: req.auth!.user.id, OR: [{ businessId: null }, { businessId: { in: ids } }] },
    orderBy: { updatedAt: "desc" }, take: 50,
    select: { id: true, title: true, businessId: true, updatedAt: true, business: { select: { name: true, brandColor: true, isDemo: true } } },
  });
  res.json({ conversations });
});

assistantRouter.post("/conversations", async (req, res) => {
  const { businessId } = parse(z.object({ businessId: z.string().nullish() }), req.body ?? {});
  if (businessId) await scopedBusinessIds(req.auth!.user.id, businessId); // 404 if not a member
  const c = await prisma.aiConversation.create({ data: { userId: req.auth!.user.id, businessId: businessId ?? null }, select: { id: true, title: true, businessId: true, updatedAt: true } });
  res.status(201).json({ conversation: c });
});

assistantRouter.get("/conversations/:id", async (req, res) => {
  const c = await loadConversation(req.auth!.user.id, String(req.params.id));
  res.json({
    conversation: { id: c.id, title: c.title, businessId: c.businessId, business: c.business, updatedAt: c.updatedAt },
    messages: c.messages.map((m) => ({ id: m.id, role: m.role, text: m.text, activity: m.activity ?? [], createdAt: m.createdAt })),
  });
});

assistantRouter.post("/conversations/:id/messages", aiLimiter, async (req, res) => {
  const { content } = parse(z.object({ content: z.string().trim().min(1, "Type a message").max(4000) }), req.body);
  const message = await sendMessage(req.auth!.user.id, String(req.params.id), content);
  res.status(201).json({ message });
});

assistantRouter.delete("/conversations/:id", async (req, res) => {
  const c = await loadConversation(req.auth!.user.id, String(req.params.id));
  await prisma.aiConversation.delete({ where: { id: c.id } });
  await audit(req, "assistant.conversation_delete", { businessId: c.businessId ?? undefined, targetType: "ai_conversation", targetId: c.id });
  res.json({ ok: true });
});
