import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../lib/errors.js";
import type { IntegrationProvider } from "../../generated/prisma/client.js";
import { getAccessToken } from "./oauth.js";
import { gmail } from "./providers/gmail.js";
import { graph } from "./providers/graph.js";
import { demo } from "./providers/demo.js";
import type { MailProvider } from "./providers/types.js";
import { ProviderError } from "./providers/http.js";
import { detectInjection, phishingSignals } from "./security.js";

export function providerFor(p: IntegrationProvider): MailProvider {
  if (p === "GOOGLE") return gmail;
  if (p === "MICROSOFT") return graph;
  if (p === "DEMO") return demo;
  throw new HttpError(400, "Unsupported email provider");
}

/** Pulls recent mail for one account and upserts it. Read-only at the provider. */
export async function syncAccount(emailAccountId: string) {
  const account = await prisma.emailAccount.findUnique({ where: { id: emailAccountId }, include: { integration: true } });
  if (!account) throw new HttpError(404, "Account not found");
  if (account.integration.status !== "CONNECTED") throw new HttpError(409, "This account isn't connected. Reconnect it from Integrations.", "needs_reauth");
  let created = 0;
  try {
    const token = await getAccessToken(account.integration);
    const threads = await providerFor(account.provider).listRecent(token, account.address);
    for (const t of threads) {
      const last = t.messages[t.messages.length - 1]!;
      const inbound = t.messages.filter((m) => m.direction === "INBOUND");
      const signals = inbound.length ? phishingSignals({ fromAddress: inbound[inbound.length - 1]!.fromAddress, fromName: inbound[inbound.length - 1]!.fromName, subject: t.subject, body: inbound.map((m) => m.bodyText).join("\n") }) : { score: 0, reasons: [] };
      const injection = inbound.some((m) => detectInjection(`${m.subject}\n${m.bodyText}`));
      const participants = [...new Set(t.messages.flatMap((m) => [m.fromAddress, ...m.to, ...m.cc]))].filter((a) => a && a !== account.address).join(", ");
      const existing = await prisma.emailThread.findUnique({ where: { emailAccountId_providerThreadId: { emailAccountId: account.id, providerThreadId: t.providerThreadId } }, include: { messages: { select: { providerMessageId: true } } } });
      const known = new Set(existing?.messages.map((m) => m.providerMessageId) ?? []);
      const fresh = t.messages.filter((m) => !known.has(m.providerMessageId));
      const base = {
        subject: t.subject.slice(0, 500), snippet: t.snippet, folder: t.folder, participants: participants.slice(0, 1000),
        lastMessageAt: last.sentAt, needsReply: last.direction === "INBOUND" && t.folder === "INBOX",
        phishingSignals: signals.score > 0 ? { score: signals.score, reasons: signals.reasons } : undefined, injectionSuspected: injection,
        category: t.folder === "SPAM" ? ("SPAM" as const) : signals.score >= 60 ? ("PHISHING_SUSPECTED" as const) : undefined,
      };
      const thread = existing
        ? await prisma.emailThread.update({
            where: { id: existing.id },
            // Read state is kept locally (read-only scopes can't change it at the provider);
            // only new inbound mail marks a thread unread again.
            data: { ...base, category: base.category ?? existing.category, ...(fresh.some((m) => m.direction === "INBOUND") ? { isUnread: true, isArchived: false } : {}), isImportant: existing.isImportant || t.isImportant },
          })
        : await prisma.emailThread.create({
            data: { ...base, category: base.category ?? "UNCATEGORISED", businessId: account.businessId, emailAccountId: account.id, providerThreadId: t.providerThreadId, isUnread: t.isUnread, isImportant: t.isImportant },
          });
      if (!existing) created++;
      if (fresh.length) {
        await prisma.message.createMany({
          data: fresh.map((m) => ({
            businessId: account.businessId, channel: "EMAIL" as const, direction: m.direction, emailThreadId: thread.id,
            providerMessageId: m.providerMessageId, internetMessageId: m.internetMessageId, fromName: m.fromName, fromAddress: m.fromAddress,
            toAddresses: m.to.join(", "), ccAddresses: m.cc.join(", "), subject: m.subject, bodyText: m.bodyText, sentAt: m.sentAt,
          })),
        });
      }
      if (!existing && signals.score >= 60) {
        const admins = await prisma.membership.findMany({ where: { businessId: account.businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
        await prisma.notification.createMany({
          data: admins.map((a) => ({ userId: a.userId, businessId: account.businessId, type: "IMPORTANT_EMAIL" as const, title: `Possible phishing email: "${t.subject.slice(0, 80)}"`, body: signals.reasons.join(". "), link: `/emails?thread=${thread.id}` })),
        });
      }
    }
    await prisma.emailAccount.update({ where: { id: account.id }, data: { lastSyncAt: new Date(), syncError: null } });
    await prisma.integration.update({ where: { id: account.integrationId }, data: { lastSyncAt: new Date(), lastError: null } });
    return { threads: threads.length, created };
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 300) : "Sync failed";
    await prisma.emailAccount.update({ where: { id: account.id }, data: { syncError: message } });
    if (e instanceof ProviderError && e.reauth) {
      await prisma.integration.update({ where: { id: account.integrationId }, data: { status: "NEEDS_REAUTH", lastError: message } });
    }
    throw e instanceof HttpError ? e : new HttpError(502, `Couldn't sync ${account.address}: ${message}`, "sync_failed");
  }
}

/** Background loop: syncs every connected real mailbox. */
export async function syncAllConnected() {
  const accounts = await prisma.emailAccount.findMany({ where: { integration: { status: "CONNECTED" }, provider: { in: ["GOOGLE", "MICROSOFT"] } }, select: { id: true } });
  for (const a of accounts) {
    await syncAccount(a.id).catch((e) => console.warn(`[email-sync] ${a.id}: ${e instanceof Error ? e.message : e}`));
  }
}
