import { Router } from "express";
import type { IntegrationProvider } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { scopedBusinessIds } from "../dashboard/service.js";

export const integrationsRouter = Router();

// What the server knows about each integration. `appConfigured` only means the
// app-level credentials exist in the environment; a business is connected only
// when an Integration row says CONNECTED after a real OAuth/API handshake.
const CATALOG: { provider: IntegrationProvider; label: string; phase: number; appConfigured: () => boolean }[] = [
  { provider: "ANTHROPIC", label: "Claude (Anthropic API)", phase: 1, appConfigured: () => !!env.ANTHROPIC_API_KEY },
  { provider: "GOOGLE", label: "Gmail & Google Calendar", phase: 2, appConfigured: () => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) },
  { provider: "MICROSOFT", label: "Outlook & Microsoft 365", phase: 2, appConfigured: () => !!(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) },
  { provider: "IMAP", label: "Other email (IMAP)", phase: 2, appConfigured: () => false },
  { provider: "WHATSAPP", label: "WhatsApp Business Platform", phase: 4, appConfigured: () => !!(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN) },
  { provider: "OPEN_BANKING", label: "Bank feeds (Open Banking)", phase: 5, appConfigured: () => false },
];

integrationsRouter.get("/", async (req, res) => {
  const ids = await scopedBusinessIds(req.auth!.user.id);
  const rows = await prisma.integration.findMany({
    where: { businessId: { in: ids } },
    select: { id: true, provider: true, status: true, displayName: true, scopes: true, lastSyncAt: true, lastError: true, connectedAt: true, business: { select: { id: true, name: true } } },
  });
  res.json({
    integrations: CATALOG.map((c) => ({
      provider: c.provider,
      label: c.label,
      phase: c.phase,
      appConfigured: c.appConfigured(),
      connectFlowAvailable: ["ANTHROPIC", "GOOGLE", "MICROSOFT", "WHATSAPP"].includes(c.provider),
      ...(c.provider === "WHATSAPP" ? { defaultPhoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || null, webhookPath: "/api/whatsapp/webhook" } : {}),
      connections: rows.filter((r) => r.provider === c.provider),
    })),
  });
});
