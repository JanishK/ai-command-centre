import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { badRequest, HttpError } from "../../lib/errors.js";
import { encrypt } from "../../lib/crypto.js";
import { audit } from "../../lib/audit.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { consumeState, exchangeCode, fetchMailboxAddress, revokeAtProvider, scopesGrantCalendar, scopesGrantSend, startAuth, type OAuthProvider } from "./oauth.js";
import { syncAccount } from "./sync.js";
import { syncCalendar } from "../calendar/sync.js";
import { analyseThread, draftReply, type Analysis } from "./ai.js";
import { accountFor, requireRoleFor, threadFor } from "./access.js";

export const emailRouter = Router();

const providerParam = z.enum(["google", "microsoft"]).transform((p) => p.toUpperCase() as OAuthProvider);

// ── Connecting accounts ─────────────────────────────────
// Start: returns the provider URL. ADMIN+ of the business.
emailRouter.post("/businesses/:businessId/email/connect/:provider", requireBusinessRole("ADMIN"), async (req, res) => {
  const provider = parse(providerParam, req.params.provider);
  const authUrl = await startAuth({ provider, purpose: "connect", userId: req.auth!.user.id, sessionId: req.auth!.session.id, businessId: req.membership!.businessId });
  res.json({ authUrl });
});

// Separate, explicit step to request compose/send permission for one account.
emailRouter.post("/email/accounts/:accountId/enable-send", async (req, res) => {
  const account = await accountFor(req.auth!.user.id, String(req.params.accountId), "ADMIN");
  if (account.provider === "DEMO") throw badRequest("The demo inbox can already 'send' (nothing is delivered).");
  const authUrl = await startAuth({
    provider: account.provider as OAuthProvider, purpose: "enable_send", userId: req.auth!.user.id, sessionId: req.auth!.session.id,
    businessId: account.businessId, emailAccountId: account.id, loginHint: account.address,
  });
  res.json({ authUrl });
});

// Separate, explicit step to request read-only calendar access for one account.
emailRouter.post("/email/accounts/:accountId/enable-calendar", async (req, res) => {
  const account = await accountFor(req.auth!.user.id, String(req.params.accountId), "ADMIN");
  if (account.provider === "DEMO") throw badRequest("The demo inbox has no calendar to connect.");
  const authUrl = await startAuth({
    provider: account.provider as OAuthProvider, purpose: "enable_calendar", userId: req.auth!.user.id, sessionId: req.auth!.session.id,
    businessId: account.businessId, emailAccountId: account.id, loginHint: account.address,
  });
  res.json({ authUrl });
});

// Completion: the web app posts the code + state it received on its callback page.
emailRouter.post("/email/oauth/:provider/complete", async (req, res) => {
  const provider = parse(providerParam, req.params.provider);
  const { code, state } = parse(z.object({ code: z.string().min(1).max(2048), state: z.string().min(20).max(200) }), req.body);
  const st = await consumeState(state, provider, req.auth!.session.id, req.auth!.user.id);
  await requireRoleFor(req.auth!.user.id, st.businessId, "ADMIN");
  const purpose = st.purpose === "enable_send" || st.purpose === "enable_calendar" ? st.purpose : "connect";
  const tokens = await exchangeCode(provider, code, st.codeVerifier, purpose);
  const address = await fetchMailboxAddress(provider, tokens.access_token);
  if (!address) throw new HttpError(502, "The provider didn't return a mailbox address.");

  let account;
  if (purpose !== "connect") {
    account = await prisma.emailAccount.findUnique({ where: { id: st.emailAccountId ?? "" }, include: { integration: true } });
    if (!account || account.businessId !== st.businessId) throw badRequest("Account not found");
    if (account.address !== address) throw badRequest(`You signed in as ${address}, but this account is ${account.address}. Try again and choose the right account.`);
  } else {
    account = await prisma.emailAccount.findUnique({ where: { businessId_address: { businessId: st.businessId, address } }, include: { integration: true } });
  }
  const grantedScopes = tokens.scope ?? "";
  const mergedScopes = [...new Set([...(account?.integration.scopes ?? "").split(" "), ...grantedScopes.split(" ")])].filter(Boolean).join(" ");
  const credData = {
    accessTokenEnc: encrypt(tokens.access_token),
    expiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000),
    ...(tokens.refresh_token ? { refreshTokenEnc: encrypt(tokens.refresh_token) } : {}),
  };
  const integration = account
    ? await prisma.integration.update({ where: { id: account.integrationId }, data: { status: "CONNECTED", scopes: mergedScopes, lastError: null, connectedAt: new Date(), connectedById: req.auth!.user.id } })
    : await prisma.integration.create({ data: { businessId: st.businessId, provider, status: "CONNECTED", scopes: mergedScopes, displayName: address, externalAccountId: address, connectedAt: new Date(), connectedById: req.auth!.user.id } });
  await prisma.oAuthCredential.upsert({ where: { integrationId: integration.id }, create: { integrationId: integration.id, refreshTokenEnc: null, ...credData }, update: credData });
  const canSend = scopesGrantSend(provider, mergedScopes);
  const canReadCalendar = scopesGrantCalendar(provider, mergedScopes);
  const saved = account
    ? await prisma.emailAccount.update({ where: { id: account.id }, data: { canSend, canReadCalendar, syncError: null } })
    : await prisma.emailAccount.create({ data: { businessId: st.businessId, integrationId: integration.id, provider, address, canSend, canReadCalendar } });
  await audit(req, purpose === "enable_send" ? "email.enable_send" : purpose === "enable_calendar" ? "calendar.enable" : "email.connect", { businessId: st.businessId, targetType: "email_account", targetId: saved.id, metadata: { provider, address, scopes: mergedScopes } });
  // First sync in the background; the UI shows progress via lastSyncAt.
  if (purpose === "enable_calendar") syncCalendar(saved.id).catch(() => undefined);
  else syncAccount(saved.id).catch(() => undefined);
  res.json({ account: { id: saved.id, address, canSend, canReadCalendar, businessId: st.businessId }, purpose });
});

// Disconnect: revoke at the provider where supported, delete tokens, delete synced mail.
emailRouter.delete("/email/accounts/:accountId", async (req, res) => {
  const account = await accountFor(req.auth!.user.id, String(req.params.accountId), "ADMIN");
  const revocation = await revokeAtProvider(account.integration);
  await prisma.integration.delete({ where: { id: account.integrationId } }); // cascades to credential, account, threads, messages
  await audit(req, "email.disconnect", { businessId: account.businessId, targetType: "email_account", targetId: account.id, metadata: { address: account.address, revocation } });
  res.json({ ok: true, revocation });
});

emailRouter.get("/email/accounts", async (req, res) => {
  const ids = await scopedBusinessIds(req.auth!.user.id);
  const accounts = await prisma.emailAccount.findMany({
    where: { businessId: { in: ids } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, address: true, provider: true, canSend: true, canReadCalendar: true, calendarSyncedAt: true, calendarError: true, lastSyncAt: true, syncError: true, businessId: true,
      business: { select: { name: true, brandColor: true, isDemo: true } }, integration: { select: { status: true, scopes: true } },
      _count: { select: { threads: { where: { isUnread: true, isArchived: false, folder: "INBOX" } } } },
    },
  });
  res.json({ accounts });
});

emailRouter.post("/email/accounts/:accountId/sync", async (req, res) => {
  const account = await accountFor(req.auth!.user.id, String(req.params.accountId), "MEMBER");
  res.json(await syncAccount(account.id));
});

// ── Reading mail ────────────────────────────────────────
const listQuery = z.object({
  businessId: z.string().optional(),
  accountId: z.string().optional(),
  folder: z.enum(["inbox", "sent", "spam", "archived", "all"]).default("inbox"),
  filter: z.enum(["all", "unread", "important", "needs_reply", "phishing"]).default("all"),
  category: z.string().optional(),
  q: z.string().trim().max(200).optional(),
});

emailRouter.get("/email/threads", async (req, res) => {
  const q = parse(listQuery, req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  const where: Prisma.EmailThreadWhereInput = { businessId: { in: ids } };
  if (q.accountId) where.emailAccountId = q.accountId;
  if (q.folder === "archived") where.isArchived = true;
  else if (q.folder !== "all") Object.assign(where, { isArchived: false, folder: q.folder.toUpperCase() as "INBOX" | "SENT" | "SPAM" });
  if (q.filter === "unread") where.isUnread = true;
  if (q.filter === "important") where.isImportant = true;
  if (q.filter === "needs_reply") where.needsReply = true;
  if (q.filter === "phishing") where.OR = [{ category: "PHISHING_SUSPECTED" }, { injectionSuspected: true }];
  if (q.category) where.category = q.category as Prisma.EmailThreadWhereInput["category"];
  if (q.q) {
    where.AND = [{ OR: [
      { subject: { contains: q.q, mode: "insensitive" } }, { participants: { contains: q.q, mode: "insensitive" } }, { snippet: { contains: q.q, mode: "insensitive" } },
      { messages: { some: { bodyText: { contains: q.q, mode: "insensitive" } } } },
    ] }];
  }
  const threads = await prisma.emailThread.findMany({
    where, orderBy: { lastMessageAt: "desc" }, take: 100,
    select: {
      id: true, subject: true, snippet: true, category: true, isImportant: true, isUnread: true, needsReply: true, folder: true, isArchived: true,
      participants: true, lastMessageAt: true, aiSummary: true, injectionSuspected: true, phishingSignals: true, businessId: true,
      emailAccount: { select: { id: true, address: true, provider: true } }, business: { select: { name: true, brandColor: true, isDemo: true } },
      _count: { select: { messages: true } },
    },
  });
  res.json({ threads });
});

emailRouter.get("/email/threads/:threadId", async (req, res) => {
  const t = await threadFor(req.auth!.user.id, String(req.params.threadId));
  const thread = await prisma.emailThread.findUniqueOrThrow({
    where: { id: t.id },
    include: {
      messages: { orderBy: { sentAt: "asc" }, select: { id: true, direction: true, fromName: true, fromAddress: true, toAddresses: true, ccAddresses: true, subject: true, bodyText: true, sentAt: true } },
      emailAccount: { select: { id: true, address: true, provider: true, canSend: true } },
      business: { select: { name: true, brandColor: true, isDemo: true } },
    },
  });
  const approvals = await prisma.pendingApproval.findMany({ where: { emailThreadId: t.id }, orderBy: { createdAt: "desc" }, take: 10 });
  if (thread.isUnread) await prisma.emailThread.update({ where: { id: t.id }, data: { isUnread: false } });
  res.json({ thread: { ...thread, isUnread: false }, approvals });
});

emailRouter.patch("/email/threads/:threadId", async (req, res) => {
  const t = await threadFor(req.auth!.user.id, String(req.params.threadId), "MEMBER");
  const data = parse(z.object({ isUnread: z.boolean(), isImportant: z.boolean(), isArchived: z.boolean(), needsReply: z.boolean() }).partial(), req.body);
  const thread = await prisma.emailThread.update({ where: { id: t.id }, data, select: { id: true, isUnread: true, isImportant: true, isArchived: true, needsReply: true } });
  res.json({ thread });
});

// ── AI ──────────────────────────────────────────────────
emailRouter.post("/email/threads/:threadId/analyse", aiLimiter, async (req, res) => {
  const t = await threadFor(req.auth!.user.id, String(req.params.threadId), "MEMBER");
  const thread = await analyseThread(t.id, req.auth!.user.id);
  res.json({ analysis: thread.aiAnalysis, category: thread.category });
});

emailRouter.post("/email/threads/:threadId/draft", aiLimiter, async (req, res) => {
  const t = await threadFor(req.auth!.user.id, String(req.params.threadId), "MEMBER");
  const { instructions } = parse(z.object({ instructions: z.string().max(2000).optional() }), req.body ?? {});
  const approval = await draftReply(t.id, req.auth!.user.id, instructions);
  await audit(req, "email.ai_draft", { businessId: t.businessId, targetType: "approval", targetId: approval.id });
  res.status(201).json({ approval });
});

// Turn an AI-found action item or deadline into a task (owner-initiated).
emailRouter.post("/email/threads/:threadId/tasks", async (req, res) => {
  const t = await threadFor(req.auth!.user.id, String(req.params.threadId), "MEMBER");
  const body = parse(z.object({ title: z.string().trim().min(1).max(200), dueAt: z.coerce.date().optional().nullable() }), req.body);
  const thread = await prisma.emailThread.findUniqueOrThrow({ where: { id: t.id }, select: { aiAnalysis: true } });
  const known = thread.aiAnalysis as Analysis | null;
  const task = await prisma.task.create({
    data: { businessId: t.businessId, title: body.title, dueAt: body.dueAt ?? null, source: "EMAIL", sourceRef: t.id, createdById: req.auth!.user.id, priority: known?.isUrgent ? "HIGH" : "MEDIUM" },
  });
  res.status(201).json({ task });
});
