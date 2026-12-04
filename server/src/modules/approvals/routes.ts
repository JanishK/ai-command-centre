import { Router } from "express";
import { sendWhatsAppApproval, waEffective } from "../whatsapp/send.js";
import { windowOpen } from "../whatsapp/cloud.js";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { parse, parsePatch } from "../../lib/validate.js";
import { badRequest, HttpError, notFound } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { requireRoleFor } from "../email/access.js";
import { getAccessToken } from "../email/oauth.js";
import { providerFor } from "../email/sync.js";
import { headerSafe, isEmail } from "../email/providers/mime.js";

export const approvalsRouter = Router();

// The only shape an email action can take. Re-validated at every step.
const address = z.string().trim().toLowerCase().refine(isEmail, "Invalid email address");
const EmailPayload = z.object({
  emailAccountId: z.string(),
  to: z.array(address).min(1, "Add at least one recipient").max(20),
  cc: z.array(address).max(20).default([]),
  subject: z.string().trim().min(1).max(300).transform(headerSafe),
  body: z.string().trim().min(1, "The message is empty").max(50_000),
  inReplyTo: z.string().max(998).nullish(),
  replyToProviderMessageId: z.string().max(500).nullish(),
  assumptions: z.array(z.string()).optional(),
});
type EmailPayload = z.infer<typeof EmailPayload>;

const effective = (a: { payload: Prisma.JsonValue; editedPayload: Prisma.JsonValue | null }) =>
  EmailPayload.parse({ ...(a.payload as object), ...((a.editedPayload as object | null) ?? {}) });

async function load(userId: string, id: string, min: "MEMBER" | "ADMIN") {
  const a = await prisma.pendingApproval.findUnique({ where: { id } });
  if (!a) throw notFound("Approval not found");
  await requireRoleFor(userId, a.businessId, min);
  return a;
}

approvalsRouter.get("/", async (req, res) => {
  const { status, businessId } = parse(z.object({ status: z.enum(["PENDING", "all"]).default("PENDING"), businessId: z.string().optional() }), req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, businessId);
  const rows = await prisma.pendingApproval.findMany({
    where: { businessId: { in: ids }, ...(status === "PENDING" ? { status: "PENDING" } : {}) },
    orderBy: [{ isUrgent: "desc" }, { createdAt: "desc" }], take: 100,
    include: { business: { select: { name: true, brandColor: true, isDemo: true } }, aiResponse: { select: { model: true, createdAt: true } }, decidedBy: { select: { name: true } } },
  });
  const threadIds = rows.map((r) => r.emailThreadId).filter((x): x is string => !!x);
  const threads = await prisma.emailThread.findMany({ where: { id: { in: threadIds } }, select: { id: true, subject: true, emailAccount: { select: { address: true, provider: true, canSend: true } } } });
  const convoIds = rows.map((r) => r.waConversationId).filter((x): x is string => !!x);
  const convos = await prisma.whatsAppConversation.findMany({ where: { id: { in: convoIds } }, select: { id: true, contactName: true, waContactId: true, lastInboundAt: true, number: { select: { displayPhone: true, isDemo: true } } } });
  res.json({ approvals: rows.map((r) => ({
    ...r,
    effective: r.action === "SEND_WHATSAPP" ? safeWa(r) : safeEffective(r),
    thread: threads.find((t) => t.id === r.emailThreadId) ?? null,
    whatsapp: (() => { const c = convos.find((x) => x.id === r.waConversationId); return c ? { ...c, windowOpen: windowOpen(c.lastInboundAt) } : null; })(),
  })) });
});

function safeWa(a: { payload: Prisma.JsonValue; editedPayload: Prisma.JsonValue | null }) {
  try { return waEffective(a); } catch { return null; }
}

function safeEffective(a: { payload: Prisma.JsonValue; editedPayload: Prisma.JsonValue | null }) {
  try { return effective(a); } catch { return null; }
}

// Step 2: the owner edits the suggested reply.
approvalsRouter.patch("/:id", async (req, res) => {
  const a = await load(req.auth!.user.id, String(req.params.id), "MEMBER");
  if (a.status !== "PENDING") throw badRequest("This item has already been decided.");
  const edit = a.action === "SEND_WHATSAPP"
    ? parse(z.object({ body: z.string().trim().min(1, "The message is empty").max(4096) }), req.body)
    : parsePatch(EmailPayload.pick({ to: true, cc: true, subject: true, body: true }), req.body);
  const editedPayload = { ...((a.editedPayload as object | null) ?? {}), ...edit };
  const updated = await prisma.pendingApproval.update({ where: { id: a.id }, data: { editedPayload } });
  res.json({ approval: { ...updated, effective: a.action === "SEND_WHATSAPP" ? waEffective(updated) : effective(updated) } });
});

approvalsRouter.post("/:id/reject", async (req, res) => {
  const a = await load(req.auth!.user.id, String(req.params.id), "MEMBER");
  const { count } = await prisma.pendingApproval.updateMany({ where: { id: a.id, status: "PENDING" }, data: { status: "REJECTED", decidedById: req.auth!.user.id, decidedAt: new Date() } });
  if (!count) throw badRequest("This item has already been decided.");
  await audit(req, "approval.reject", { businessId: a.businessId, targetType: "approval", targetId: a.id });
  res.json({ ok: true });
});

async function prepare(a: { businessId: string; emailThreadId: string | null; payload: Prisma.JsonValue; editedPayload: Prisma.JsonValue | null }) {
  let mail: EmailPayload;
  try {
    mail = effective(a);
  } catch (e) {
    throw badRequest("The draft isn't valid yet. Check the recipients, subject and message.", e instanceof z.ZodError ? e.issues.map((i) => ({ field: i.path.join("."), message: i.message })) : undefined);
  }
  const account = await prisma.emailAccount.findUnique({ where: { id: mail.emailAccountId }, include: { integration: true } });
  // The account must belong to the same business as the approval (no cross-tenant sending).
  if (!account || account.businessId !== a.businessId) throw badRequest("The sending account no longer exists.");
  if (account.integration.status !== "CONNECTED") throw new HttpError(409, "This account needs to be reconnected before it can send.", "needs_reauth");
  if (!account.canSend) throw new HttpError(409, `Sending isn't enabled for ${account.address}. Use "Enable sending" on the Integrations page first.`, "send_not_enabled");
  const thread = a.emailThreadId ? await prisma.emailThread.findUnique({ where: { id: a.emailThreadId }, select: { providerThreadId: true, participants: true } }) : null;
  return { mail, account, thread };
}

// Step 3+4: approve and send. Requires ADMIN. Extra confirmation for new recipients.
approvalsRouter.post("/:id/send", async (req, res) => {
  const a = await load(req.auth!.user.id, String(req.params.id), "ADMIN");
  const { confirm, acknowledgeNewRecipients } = parse(z.object({ confirm: z.literal(true), acknowledgeNewRecipients: z.boolean().default(false) }), req.body);
  void confirm;
  if (a.status !== "PENDING") throw badRequest("This item has already been decided.");
  if (a.action === "SEND_WHATSAPP") { res.json(await sendWhatsAppApproval(req, a)); return; }
  if (a.action !== "SEND_EMAIL") throw badRequest("Unsupported action");
  const { mail, account, thread } = await prepare(a);
  const known = new Set((thread?.participants ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  const newRecipients = [...mail.to, ...mail.cc].filter((r) => !known.has(r));
  if (newRecipients.length && !acknowledgeNewRecipients) {
    throw new HttpError(409, "This email goes to people who aren't in the conversation. Confirm to continue.", "new_recipients", newRecipients.map((r) => ({ field: "to", message: r })));
  }
  // Atomic claim: only one request can move PENDING -> APPROVED, so a double click can't send twice.
  const { count } = await prisma.pendingApproval.updateMany({ where: { id: a.id, status: "PENDING" }, data: { status: "APPROVED", decidedById: req.auth!.user.id, decidedAt: new Date(), failureReason: null } });
  if (!count) throw badRequest("This item has already been decided.");
  try {
    const token = await getAccessToken(account.integration);
    const sent = await providerFor(account.provider).send(token, { ...mail, providerThreadId: thread?.providerThreadId }, account.address);
    await prisma.$transaction([
      prisma.pendingApproval.update({ where: { id: a.id }, data: { status: "EXECUTED", executedAt: new Date() } }),
      ...(a.emailThreadId ? [
        prisma.message.create({ data: {
          businessId: a.businessId, channel: "EMAIL", direction: "OUTBOUND", emailThreadId: a.emailThreadId, providerMessageId: sent.providerMessageId,
          fromAddress: account.address, toAddresses: mail.to.join(", "), ccAddresses: mail.cc.join(", "), subject: mail.subject,
          bodyText: account.provider === "DEMO" ? `${mail.body}\n\n[Demo inbox: this reply was not actually delivered]` : mail.body, sentAt: new Date(),
        } }),
        prisma.emailThread.update({ where: { id: a.emailThreadId }, data: { needsReply: false, lastMessageAt: new Date() } }),
      ] : []),
    ]);
    await audit(req, "email.send", { businessId: a.businessId, targetType: "approval", targetId: a.id, metadata: { from: account.address, to: mail.to, cc: mail.cc, demo: account.provider === "DEMO", edited: !!a.editedPayload } });
    res.json({ ok: true, delivered: account.provider !== "DEMO" });
  } catch (e) {
    const reason = e instanceof Error ? e.message.slice(0, 300) : "Send failed";
    // Back to PENDING so the owner can fix and retry; the failure is recorded.
    await prisma.pendingApproval.update({ where: { id: a.id }, data: { status: "PENDING", failureReason: reason, decidedById: null, decidedAt: null } });
    await audit(req, "email.send_failed", { businessId: a.businessId, targetType: "approval", targetId: a.id, metadata: { reason } });
    throw e instanceof HttpError ? e : new HttpError(502, `Sending failed: ${reason}`, "send_failed");
  }
});

// Alternative: put the approved text in the provider's Drafts folder to send from there.
approvalsRouter.post("/:id/save-draft", async (req, res) => {
  const a = await load(req.auth!.user.id, String(req.params.id), "MEMBER");
  if (a.action !== "SEND_EMAIL") throw badRequest("Only email drafts can be saved to a Drafts folder.");
  if (a.status !== "PENDING") throw badRequest("This item has already been decided.");
  const { mail, account, thread } = await prepare(a);
  const token = await getAccessToken(account.integration);
  const { providerDraftId } = await providerFor(account.provider).createDraft(token, { ...mail, providerThreadId: thread?.providerThreadId }, account.address);
  await prisma.pendingApproval.update({ where: { id: a.id }, data: { providerDraftId } });
  await audit(req, "email.save_draft", { businessId: a.businessId, targetType: "approval", targetId: a.id });
  res.json({ ok: true, providerDraftId });
});
