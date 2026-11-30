export interface NormalizedMessage {
  providerMessageId: string;
  internetMessageId?: string | null;
  fromName?: string | null;
  fromAddress: string;
  to: string[];
  cc: string[];
  subject: string;
  bodyText: string;
  sentAt: Date;
  direction: "INBOUND" | "OUTBOUND";
}

export interface NormalizedThread {
  providerThreadId: string;
  subject: string;
  snippet: string;
  isUnread: boolean;
  isImportant: boolean;
  folder: "INBOX" | "SENT" | "DRAFTS" | "SPAM" | "OTHER";
  messages: NormalizedMessage[];
}

export interface OutgoingEmail {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  providerThreadId?: string;
  inReplyTo?: string | null; // internetMessageId of the message being answered
  replyToProviderMessageId?: string | null; // Graph needs the provider id
}

export interface MailProvider {
  /** Fetches recent threads (read-only). */
  listRecent(accessToken: string, ownAddress: string): Promise<NormalizedThread[]>;
  /** Requires the separately granted compose/send permission. */
  createDraft(accessToken: string, mail: OutgoingEmail, from: string): Promise<{ providerDraftId: string }>;
  send(accessToken: string, mail: OutgoingEmail, from: string): Promise<{ providerMessageId: string | null }>;
}
