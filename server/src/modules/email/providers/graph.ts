import { clip, isEmail } from "./mime.js";
import { providerFetch } from "./http.js";
import type { MailProvider, NormalizedThread, OutgoingEmail } from "./types.js";

const API = "https://graph.microsoft.com/v1.0/me";

interface Recipient { emailAddress?: { name?: string; address?: string } }
interface GraphMessage {
  id: string; conversationId: string; subject?: string; bodyPreview?: string; body?: { contentType?: string; content?: string };
  from?: Recipient; toRecipients?: Recipient[]; ccRecipients?: Recipient[]; receivedDateTime?: string; sentDateTime?: string;
  isRead?: boolean; importance?: string; flag?: { flagStatus?: string }; internetMessageId?: string; parentFolderId?: string; isDraft?: boolean;
}

const addr = (r?: Recipient) => (r?.emailAddress?.address ?? "").toLowerCase();

export function groupGraphMessages(msgs: GraphMessage[], ownAddress: string, folders: { sent?: string; junk?: string; inbox?: string }): NormalizedThread[] {
  const byConv = new Map<string, GraphMessage[]>();
  for (const m of msgs) {
    if (m.isDraft) continue;
    byConv.set(m.conversationId, [...(byConv.get(m.conversationId) ?? []), m]);
  }
  return [...byConv.entries()].map(([conversationId, list]) => {
    list.sort((a, b) => +new Date(a.receivedDateTime ?? 0) - +new Date(b.receivedDateTime ?? 0));
    const last = list[list.length - 1]!;
    const folderOf = (m: GraphMessage) => (m.parentFolderId === folders.junk ? "SPAM" : m.parentFolderId === folders.sent ? "SENT" : m.parentFolderId === folders.inbox ? "INBOX" : "OTHER");
    const folderSet = new Set(list.map(folderOf));
    return {
      providerThreadId: conversationId,
      subject: list[0]!.subject || "(no subject)",
      snippet: (last.bodyPreview ?? "").slice(0, 300),
      isUnread: list.some((m) => m.isRead === false),
      isImportant: list.some((m) => m.importance === "high" || m.flag?.flagStatus === "flagged"),
      folder: folderSet.has("SPAM") ? "SPAM" : folderSet.has("INBOX") ? "INBOX" : folderSet.has("SENT") ? "SENT" : "OTHER",
      messages: list.map((m) => ({
        providerMessageId: m.id,
        internetMessageId: m.internetMessageId ?? null,
        fromName: m.from?.emailAddress?.name ?? null,
        fromAddress: addr(m.from),
        to: (m.toRecipients ?? []).map(addr).filter(Boolean),
        cc: (m.ccRecipients ?? []).map(addr).filter(Boolean),
        subject: m.subject || "(no subject)",
        bodyText: clip(m.body?.content ?? m.bodyPreview ?? ""),
        sentAt: new Date(m.receivedDateTime ?? m.sentDateTime ?? Date.now()),
        direction: addr(m.from) === ownAddress.toLowerCase() || m.parentFolderId === folders.sent ? "OUTBOUND" : "INBOUND",
      })),
    } satisfies NormalizedThread;
  });
}

const recipients = (list: string[]) => list.map((a) => {
  if (!isEmail(a)) throw new Error(`Invalid address: ${a}`);
  return { emailAddress: { address: a } };
});

async function draft(token: string, mail: OutgoingEmail) {
  // Reply in-thread when we know the message being answered; otherwise a new message.
  const created = mail.replyToProviderMessageId
    ? await providerFetch<{ id: string }>(`${API}/messages/${encodeURIComponent(mail.replyToProviderMessageId)}/createReply`, { token, method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    : await providerFetch<{ id: string }>(`${API}/messages`, { token, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subject: mail.subject }) });
  await providerFetch(`${API}/messages/${encodeURIComponent(created.id)}`, {
    token, method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subject: mail.subject, body: { contentType: "Text", content: mail.body }, toRecipients: recipients(mail.to), ccRecipients: recipients(mail.cc) }),
  });
  return created.id;
}

export const graph: MailProvider = {
  async listRecent(token, ownAddress) {
    const [inbox, sent, junk] = await Promise.all(
      ["inbox", "sentitems", "junkemail"].map((f) => providerFetch<{ id: string }>(`${API}/mailFolders/${f}?$select=id`, { token }).then((r) => r.id).catch(() => undefined)),
    );
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const select = "id,conversationId,subject,bodyPreview,body,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isRead,importance,flag,internetMessageId,parentFolderId,isDraft";
    const r = await providerFetch<{ value: GraphMessage[] }>(
      `${API}/messages?$top=100&$orderby=receivedDateTime desc&$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}&$select=${select}`,
      { token, headers: { Prefer: 'outlook.body-content-type="text"' } },
    );
    return groupGraphMessages(r.value ?? [], ownAddress, { inbox, sent, junk });
  },
  async createDraft(token, mail) {
    return { providerDraftId: await draft(token, mail) };
  },
  async send(token, mail) {
    const id = await draft(token, mail);
    await providerFetch(`${API}/messages/${encodeURIComponent(id)}/send`, { token, method: "POST" });
    return { providerMessageId: id };
  },
};
