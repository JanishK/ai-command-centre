import type { Request } from "express";
import { z } from "zod";
import type { PendingApproval, Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { audit } from "../../lib/audit.js";
import { HttpError, badRequest } from "../../lib/errors.js";
import { sendText, windowOpen } from "./cloud.js";

export const WaPayload = z.object({
  waConversationId: z.string(),
  to: z.string().regex(/^\d{6,20}$/),
  body: z.string().trim().min(1, "The message is empty").max(4096),
  assumptions: z.array(z.string()).optional(),
});
export type WaPayload = z.infer<typeof WaPayload>;

export const waEffective = (a: { payload: Prisma.JsonValue; editedPayload: Prisma.JsonValue | null }) =>
  WaPayload.parse({ ...(a.payload as object), ...((a.editedPayload as object | null) ?? {}) });

/**
 * Executes an approved WhatsApp reply. Checks, in order: the conversation still
 * belongs to this business, the customer messaged within 24 hours (Meta's rule
 * for free-form replies), and the number is connected. Then claims the approval
 * atomically so it can't send twice.
 */
export async function sendWhatsAppApproval(req: Request, a: PendingApproval) {
  let msg: WaPayload;
  try { msg = waEffective(a); } catch { throw badRequest("The draft isn't valid yet. Check the message."); }
  const convo = await prisma.whatsAppConversation.findUnique({ where: { id: msg.waConversationId }, include: { number: { include: { integration: true } } } });
  if (!convo || convo.businessId !== a.businessId || convo.waContactId !== msg.to) throw badRequest("This conversation no longer exists.");
  if (!convo.number) throw new HttpError(409, "This conversation's WhatsApp number has been disconnected.", "not_connected");
  if (!convo.number.isDemo && convo.number.integration.status !== "CONNECTED") throw new HttpError(409, "The WhatsApp number needs reconnecting before it can send.", "not_connected");
  if (!windowOpen(convo.lastInboundAt)) {
    throw new HttpError(409, "WhatsApp only allows free-form replies within 24 hours of the customer's last message. Outside that window you need a template message approved by Meta, which this app doesn't send yet.", "window_closed");
  }
  const { count } = await prisma.pendingApproval.updateMany({ where: { id: a.id, status: "PENDING" }, data: { status: "APPROVED", decidedById: req.auth!.user.id, decidedAt: new Date(), failureReason: null } });
  if (!count) throw badRequest("This item has already been decided.");
  try {
    const sent = convo.number.isDemo ? { providerMessageId: `demo-out-${a.id}` } : await sendText(convo.number.phoneNumberId, msg.to, msg.body);
    const now = new Date();
    await prisma.$transaction([
      prisma.pendingApproval.update({ where: { id: a.id }, data: { status: "EXECUTED", executedAt: now } }),
      prisma.message.create({ data: {
        businessId: a.businessId, channel: "WHATSAPP", direction: "OUTBOUND", waConversationId: convo.id, providerMessageId: sent.providerMessageId,
        fromAddress: convo.number.displayPhone, toAddresses: msg.to, bodyText: convo.number.isDemo ? `${msg.body}\n\n[Demo: this reply was not actually delivered]` : msg.body, sentAt: now,
      } }),
      prisma.whatsAppConversation.update({ where: { id: convo.id }, data: { needsReply: false, lastMessageAt: now } }),
    ]);
    await audit(req, "whatsapp.send", { businessId: a.businessId, targetType: "approval", targetId: a.id, metadata: { to: msg.to, demo: convo.number.isDemo, edited: !!a.editedPayload } });
    return { ok: true, delivered: !convo.number.isDemo };
  } catch (e) {
    const reason = e instanceof Error ? e.message.slice(0, 300) : "Send failed";
    await prisma.pendingApproval.update({ where: { id: a.id }, data: { status: "PENDING", failureReason: reason, decidedById: null, decidedAt: null } });
    await audit(req, "whatsapp.send_failed", { businessId: a.businessId, targetType: "approval", targetId: a.id, metadata: { reason } });
    throw e instanceof HttpError ? e : new HttpError(502, `Sending failed: ${reason}`, "send_failed");
  }
}
