import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import { HttpError } from "../../lib/errors.js";
import { providerFetch } from "../email/providers/http.js";

// Meta's official WhatsApp Business Cloud API. Nothing else is used: no
// WhatsApp Web automation, no unofficial libraries.

const graph = (path: string) => `https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${path}`;

export const cloudConfigured = () => !!(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN);

function token() {
  if (!env.WHATSAPP_ACCESS_TOKEN) throw new HttpError(409, "WhatsApp isn't configured on the server. Add the WHATSAPP_* settings to the server's environment; see Integrations for steps.", "provider_not_configured");
  return env.WHATSAPP_ACCESS_TOKEN;
}

/** Confirms the phone number exists and this token can use it. */
export async function getNumberInfo(phoneNumberId: string) {
  if (!/^\d{5,30}$/.test(phoneNumberId)) throw new HttpError(400, "A Phone Number ID is the long number shown in Meta's WhatsApp > API Setup page, not the phone number itself.");
  return providerFetch<{ id: string; display_phone_number?: string; verified_name?: string }>(graph(`${phoneNumberId}?fields=display_phone_number,verified_name`), { token: token() });
}

/** Sends a free-form text reply. Only valid inside the 24-hour customer service window. */
export async function sendText(phoneNumberId: string, to: string, body: string) {
  const r = await providerFetch<{ messages?: { id: string }[] }>(graph(`${phoneNumberId}/messages`), {
    method: "POST", token: token(), headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body, preview_url: false } }),
  });
  return { providerMessageId: r.messages?.[0]?.id ?? null };
}

/** Verifies Meta's X-Hub-Signature-256 header: HMAC-SHA256 of the raw body with the app secret. */
export function validSignature(raw: Buffer, header: string | undefined): boolean {
  if (!env.WHATSAPP_APP_SECRET || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", env.WHATSAPP_APP_SECRET).update(raw).digest("hex"));
  const given = Buffer.from(header.slice(7));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function verifyTokenMatches(given: unknown): boolean {
  if (!env.WHATSAPP_VERIFY_TOKEN || typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(env.WHATSAPP_VERIFY_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const WINDOW_MS = 24 * 60 * 60 * 1000;
export const windowOpen = (lastInboundAt: Date | null) => !!lastInboundAt && Date.now() - lastInboundAt.getTime() < WINDOW_MS;
