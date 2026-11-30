import type { OutgoingEmail } from "./types.js";

/** Removes CR/LF and other control chars so values can't inject extra headers. */
export const headerSafe = (v: string) => v.replace(/[\r\n\u0000-\u001f\u007f]+/g, " ").trim();

const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[^\s@<>(),;:"[\]]+$/;
export const isEmail = (v: string) => EMAIL_RE.test(v) && v.length <= 254;

/** RFC 2047 encoded-word for non-ASCII subjects. */
function encodeHeader(v: string) {
  const safe = headerSafe(v);
  return /^[\x20-\x7e]*$/.test(safe) ? safe : `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

/** Builds a plain-text RFC 5322 message, base64url-encoded for the Gmail API. */
export function buildRawMessage(mail: OutgoingEmail, from: string): string {
  for (const a of [...mail.to, ...mail.cc, from]) if (!isEmail(a)) throw new Error(`Invalid address: ${a}`);
  const headers = [
    `From: ${headerSafe(from)}`,
    `To: ${mail.to.map(headerSafe).join(", ")}`,
    ...(mail.cc.length ? [`Cc: ${mail.cc.map(headerSafe).join(", ")}`] : []),
    `Subject: ${encodeHeader(mail.subject)}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${headerSafe(mail.inReplyTo)}`, `References: ${headerSafe(mail.inReplyTo)}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(mail.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`, "utf8").toString("base64url");
}

/** Very small HTML-to-text for bodies that have no text/plain part. We never render email HTML. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Parses `"Name" <a@b.com>` into parts. */
export function parseAddress(v: string): { name: string | null; address: string } {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1]!.trim() || null, address: m[2]!.trim().toLowerCase() };
  return { name: null, address: v.trim().toLowerCase() };
}

export const splitAddresses = (v?: string | null) =>
  (v ?? "").split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => x.trim()).filter(Boolean).map((x) => parseAddress(x).address);

export const MAX_BODY_CHARS = 50_000;
export const clip = (s: string, n = MAX_BODY_CHARS) => (s.length > n ? `${s.slice(0, n)}\n\n[truncated]` : s);
