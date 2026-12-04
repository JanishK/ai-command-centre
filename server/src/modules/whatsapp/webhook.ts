import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { validSignature, verifyTokenMatches } from "./cloud.js";
import { ingestInbound, messageText } from "./ingest.js";

/**
 * Public webhook for Meta. Mounted before the session/CSRF middleware because
 * Meta calls it server-to-server. It's authenticated instead by:
 *  - GET: the verify token handshake (constant-time compare)
 *  - POST: X-Hub-Signature-256, an HMAC of the raw body with the app secret
 * Unsigned or badly signed requests are rejected before any parsing.
 */
export const whatsappWebhook = Router();

whatsappWebhook.get("/", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" && verifyTokenMatches(req.query["hub.verify_token"]) && typeof req.query["hub.challenge"] === "string" && /^[\w-]{1,128}$/.test(req.query["hub.challenge"])) {
    res.type("text/plain").send(req.query["hub.challenge"]);
    return;
  }
  res.sendStatus(403);
});

const Payload = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    changes: z.array(z.object({
      field: z.string(),
      value: z.object({
        metadata: z.object({ phone_number_id: z.string() }).optional(),
        contacts: z.array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string().optional() }).optional() })).optional(),
        messages: z.array(z.object({ from: z.string(), id: z.string(), timestamp: z.string(), type: z.string().optional() }).passthrough()).optional(),
      }).passthrough(),
    })),
  })),
});

// Events older than this are ignored (replay protection on top of the signature and dedup).
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

whatsappWebhook.post("/", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!validSignature(raw, req.get("x-hub-signature-256"))) {
    res.sendStatus(401);
    return;
  }
  let parsed;
  try { parsed = Payload.safeParse(JSON.parse(raw.toString("utf8"))); } catch { parsed = null; }
  // Acknowledge anything validly signed so Meta doesn't retry forever; ignore what we don't understand.
  if (!parsed?.success) { res.sendStatus(200); return; }
  try {
    for (const entry of parsed.data.entry) {
      for (const change of entry.changes) {
        const v = change.value;
        if (change.field !== "messages" || !v.metadata || !v.messages?.length) continue;
        const number = await prisma.whatsAppNumber.findUnique({ where: { phoneNumberId: v.metadata.phone_number_id }, include: { integration: { select: { status: true } } } });
        if (!number || number.integration.status !== "CONNECTED") continue;
        for (const m of v.messages) {
          const ts = new Date(Number(m.timestamp) * 1000);
          if (!Number.isFinite(ts.getTime()) || Date.now() - ts.getTime() > MAX_AGE_MS) continue;
          const name = v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? null;
          await ingestInbound(number, { from: m.from.replace(/\D/g, "").slice(0, 20), name: name?.slice(0, 120) ?? null, id: m.id, timestamp: ts, text: messageText(m as never) });
        }
      }
    }
    res.sendStatus(200);
  } catch (e) {
    console.error("[whatsapp] webhook processing failed", e);
    res.sendStatus(500); // Meta will retry; ingestion is idempotent
  }
});
