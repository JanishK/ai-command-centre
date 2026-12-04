import { prisma } from "../../lib/prisma.js";
import { detectInjection } from "../email/security.js";
import { notify } from "../../lib/notify.js";

export interface InboundMessage { from: string; name?: string | null; id: string; timestamp: Date; text: string }

const URGENT = /\b(urgent|asap|emergency|immediately|today|complain(t)?|refund|cancel(led)?|wrong order|allerg(y|ic))\b/i;

/**
 * Stores one inbound WhatsApp message. Idempotent on the provider message id,
 * because Meta retries webhooks. Returns null for duplicates.
 */
export async function ingestInbound(number: { id: string; businessId: string }, m: InboundMessage) {
  const dupe = await prisma.message.findFirst({ where: { providerMessageId: m.id, channel: "WHATSAPP", businessId: number.businessId }, select: { id: true } });
  if (dupe) return null;
  const urgent = URGENT.test(m.text);
  const injection = detectInjection(m.text);
  const convo = await prisma.whatsAppConversation.upsert({
    where: { businessId_waContactId: { businessId: number.businessId, waContactId: m.from } },
    create: {
      businessId: number.businessId, numberId: number.id, waContactId: m.from, contactName: m.name ?? null,
      optedIn: true, optedInAt: m.timestamp, lastInboundAt: m.timestamp, lastMessageAt: m.timestamp, unreadCount: 1,
      needsReply: !injection, isUrgent: urgent, injectionSuspected: injection,
    },
    update: {
      numberId: number.id, ...(m.name ? { contactName: m.name } : {}), optedIn: true, lastInboundAt: m.timestamp, lastMessageAt: m.timestamp,
      unreadCount: { increment: 1 }, needsReply: true, ...(urgent ? { isUrgent: true } : {}), ...(injection ? { injectionSuspected: true } : {}),
    },
  });
  await prisma.message.create({
    data: { businessId: number.businessId, channel: "WHATSAPP", direction: "INBOUND", waConversationId: convo.id, providerMessageId: m.id, fromName: m.name ?? null, fromAddress: m.from, bodyText: m.text.slice(0, 10_000), sentAt: m.timestamp },
  });
  if (urgent) {
    const admins = await prisma.membership.findMany({ where: { businessId: number.businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
    await notify(admins.map((a) => ({ userId: a.userId, businessId: number.businessId, type: "URGENT_WHATSAPP" as const, title: `Urgent WhatsApp from ${m.name ?? `+${m.from}`}`, body: m.text.slice(0, 200), link: `/whatsapp?c=${convo.id}` })));
  }
  return convo;
}

/** Turns a Cloud API message object into text. Media isn't downloaded; it's shown as a label. */
export function messageText(msg: { type?: string; text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }; location?: { name?: string; address?: string }; image?: { caption?: string }; document?: { filename?: string; caption?: string } }): string {
  switch (msg.type) {
    case "text": return msg.text?.body ?? "";
    case "button": return msg.button?.text ?? "[button]";
    case "interactive": return msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? "[interactive reply]";
    case "location": return `[Location] ${[msg.location?.name, msg.location?.address].filter(Boolean).join(", ")}`;
    case "image": return `[Image]${msg.image?.caption ? ` ${msg.image.caption}` : ""}`;
    case "document": return `[Document] ${msg.document?.filename ?? ""}${msg.document?.caption ? ` ${msg.document.caption}` : ""}`;
    default: return `[${msg.type ?? "unsupported"} message: open WhatsApp to view]`;
  }
}
