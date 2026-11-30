import { buildRawMessage, clip, htmlToText, parseAddress, splitAddresses } from "./mime.js";
import { providerFetch } from "./http.js";
import type { MailProvider, NormalizedMessage, NormalizedThread, OutgoingEmail } from "./types.js";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

interface GmailPart { mimeType?: string; body?: { data?: string }; parts?: GmailPart[]; headers?: { name: string; value: string }[] }
interface GmailMessage { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: GmailPart }
interface GmailThread { id: string; messages?: GmailMessage[] }

const decode = (data?: string) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");

function findPart(part: GmailPart | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return decode(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found) return found;
  }
  return null;
}

export function parseGmailMessage(m: GmailMessage, ownAddress: string): NormalizedMessage {
  const h = (name: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? "";
  const from = parseAddress(h("From"));
  const text = findPart(m.payload, "text/plain") ?? htmlToText(findPart(m.payload, "text/html") ?? m.snippet ?? "");
  return {
    providerMessageId: m.id,
    internetMessageId: h("Message-ID") || h("Message-Id") || null,
    fromName: from.name,
    fromAddress: from.address,
    to: splitAddresses(h("To")),
    cc: splitAddresses(h("Cc")),
    subject: h("Subject") || "(no subject)",
    bodyText: clip(text),
    sentAt: new Date(Number(m.internalDate ?? Date.now())),
    direction: m.labelIds?.includes("SENT") || from.address === ownAddress.toLowerCase() ? "OUTBOUND" : "INBOUND",
  };
}

export function parseGmailThread(t: GmailThread, ownAddress: string): NormalizedThread | null {
  const msgs = (t.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  if (!msgs.length) return null;
  const labels = new Set(msgs.flatMap((m) => m.labelIds ?? []));
  const messages = msgs.map((m) => parseGmailMessage(m, ownAddress));
  const last = msgs[msgs.length - 1]!;
  return {
    providerThreadId: t.id,
    subject: messages[0]!.subject,
    snippet: (last.snippet ?? "").slice(0, 300),
    isUnread: labels.has("UNREAD"),
    isImportant: labels.has("IMPORTANT") || labels.has("STARRED"),
    folder: labels.has("SPAM") ? "SPAM" : labels.has("INBOX") ? "INBOX" : labels.has("SENT") ? "SENT" : "OTHER",
    messages,
  };
}

export const gmail: MailProvider = {
  async listRecent(token, ownAddress) {
    const list = await providerFetch<{ threads?: { id: string }[] }>(`${API}/threads?maxResults=40&q=${encodeURIComponent("newer_than:30d -in:drafts")}&includeSpamTrash=true`, { token });
    const threads: NormalizedThread[] = [];
    // Small concurrency to stay well inside Gmail's per-user quota.
    const ids = (list.threads ?? []).map((t) => t.id);
    for (let i = 0; i < ids.length; i += 5) {
      const batch = await Promise.all(ids.slice(i, i + 5).map((id) => providerFetch<GmailThread>(`${API}/threads/${id}?format=full`, { token })));
      for (const t of batch) {
        const parsed = parseGmailThread(t, ownAddress);
        if (parsed) threads.push(parsed);
      }
    }
    return threads;
  },
  async createDraft(token, mail: OutgoingEmail, from) {
    const r = await providerFetch<{ id: string }>(`${API}/drafts`, {
      token, method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: { raw: buildRawMessage(mail, from), threadId: mail.providerThreadId } }),
    });
    return { providerDraftId: r.id };
  },
  async send(token, mail, from) {
    const r = await providerFetch<{ id: string }>(`${API}/messages/send`, {
      token, method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw: buildRawMessage(mail, from), threadId: mail.providerThreadId }),
    });
    return { providerMessageId: r.id ?? null };
  },
};
