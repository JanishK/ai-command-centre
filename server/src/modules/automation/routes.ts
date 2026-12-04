import express, { Router, type Request } from "express";
import rateLimit from "express-rate-limit";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { HttpError, badRequest, forbidden, notFound, unauthorized } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import { randomToken, sha256 } from "../../lib/crypto.js";
import { env } from "../../config/env.js";
import { hasRole, requireBusinessRole } from "../../middleware/businessAccess.js";
import { ACTIONS, commandSchema, syncSchema } from "./schema.js";
import { MAX_OPEN_COMMANDS, OFFLINE_AFTER_MS, asSnapshot, expireCommands, notifyChanges } from "./service.js";

const TOKEN_PREFIX = "sfk_";
const message = { error: { code: "rate_limited", message: "Too many requests. Please wait and try again." } };

// ───────────── Called by the Shorts Factory computer (sync token, no cookies) ─────────────
// Mounted before the session/CSRF middleware: it uses a bearer token, never cookies, so
// a browser can't be tricked into calling it. Its own body limit and rate limit.
export const automationAgentRouter = Router();
automationAgentRouter.use(
  rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false, skip: () => env.NODE_ENV === "test", message }),
  express.json({ limit: "256kb" }),
);

async function linkFromToken(req: Request) {
  const header = req.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 200) throw unauthorized("Missing or invalid sync token");
  const link = await prisma.automationLink.findUnique({ where: { tokenHash: sha256(token) }, include: { business: { select: { archivedAt: true } } } });
  if (!link || link.business.archivedAt) throw unauthorized("Missing or invalid sync token");
  return link;
}

// POST /api/automation/sync  { snapshot?, results? } -> { commands, pollSeconds }
automationAgentRouter.post("/sync", async (req, res) => {
  const link = await linkFromToken(req);
  const body = parse(syncSchema, req.body);
  const now = new Date();

  // Results only for this link's own commands that are waiting for one.
  for (const r of body.results) {
    await prisma.automationCommand.updateMany({
      where: { id: r.id, linkId: link.id, status: "SENT" },
      data: { status: r.ok ? "DONE" : "FAILED", resultMessage: r.message ?? null, finishedAt: now },
    });
  }

  if (body.snapshot) {
    const prev = asSnapshot(link.snapshot);
    await prisma.automationLink.update({ where: { id: link.id }, data: { snapshot: body.snapshot as unknown as Prisma.InputJsonValue, lastSyncAt: now } });
    await notifyChanges(link.businessId, prev, body.snapshot);
  } else {
    await prisma.automationLink.update({ where: { id: link.id }, data: { lastSyncAt: now } });
  }

  await expireCommands(link.id, now);
  const queued = await prisma.automationCommand.findMany({
    where: { linkId: link.id, status: "QUEUED" },
    orderBy: { createdAt: "asc" },
    take: 10,
    select: { id: true, action: true, params: true },
  });
  if (queued.length) {
    // Only hand over commands still QUEUED, so two overlapping syncs can't both run one.
    await prisma.automationCommand.updateMany({ where: { id: { in: queued.map((c) => c.id) }, status: "QUEUED" }, data: { status: "SENT", sentAt: now } });
  }
  res.json({ commands: queued, pollSeconds: 60 });
});

// ───────────── Used by the web app (session + business role) ─────────────
export const automationRouter = Router();

const commandSelect = { id: true, action: true, params: true, label: true, status: true, resultMessage: true, createdAt: true, finishedAt: true } as const;

// GET /api/businesses/:businessId/automation
automationRouter.get("/businesses/:businessId/automation", requireBusinessRole("VIEWER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const link = await prisma.automationLink.findUnique({ where: { businessId } });
  if (!link) return res.json({ link: null, commands: [] });
  await expireCommands(link.id);
  const commands = await prisma.automationCommand.findMany({ where: { linkId: link.id }, orderBy: { createdAt: "desc" }, take: 20, select: commandSelect });
  res.json({
    link: {
      kind: link.kind,
      tokenHint: link.tokenHint,
      createdAt: link.createdAt,
      lastSyncAt: link.lastSyncAt,
      online: !!link.lastSyncAt && Date.now() - link.lastSyncAt.getTime() < OFFLINE_AFTER_MS,
      snapshot: link.snapshot,
    },
    commands,
  });
});

// POST /api/businesses/:businessId/automation/link -> { token } (shown once). Creates or replaces the token.
automationRouter.post("/businesses/:businessId/automation/link", requireBusinessRole("OWNER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const token = TOKEN_PREFIX + randomToken(32);
  const data = { tokenHash: sha256(token), tokenHint: token.slice(-4) };
  const existing = await prisma.automationLink.findUnique({ where: { businessId } });
  if (existing) await prisma.automationLink.update({ where: { businessId }, data: { ...data, rotatedAt: new Date() } });
  else await prisma.automationLink.create({ data: { ...data, businessId, createdById: req.auth!.user.id } });
  await audit(req, existing ? "automation.token_rotated" : "automation.linked", { businessId, targetType: "automation", metadata: { kind: "shorts_factory" } });
  res.status(existing ? 200 : 201).json({ token, apiUrl: `${env.APP_ORIGIN}/api/automation/sync` });
});

// DELETE /api/businesses/:businessId/automation/link — the old token stops working at once.
automationRouter.delete("/businesses/:businessId/automation/link", requireBusinessRole("OWNER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const { count } = await prisma.automationLink.deleteMany({ where: { businessId } });
  if (!count) throw notFound("Nothing is linked to this business");
  await audit(req, "automation.unlinked", { businessId, targetType: "automation" });
  res.json({ ok: true });
});

// POST /api/businesses/:businessId/automation/commands { action, targetId?, note? }
automationRouter.post("/businesses/:businessId/automation/commands", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const input = parse(commandSchema, req.body);
  const spec = ACTIONS[input.action];
  if (!hasRole(req.membership!.role, spec.minRole)) throw forbidden("Only an owner or admin can approve videos for publishing");
  const link = await prisma.automationLink.findUnique({ where: { businessId } });
  if (!link) throw notFound("Shorts Factory isn't linked to this business yet");

  // The target must be something the computer actually reported, so the queue only
  // ever holds actions on real, current items.
  let label: string = spec.label;
  if (spec.target) {
    if (!input.targetId) throw badRequest("Pick an item for this action");
    const snap = asSnapshot(link.snapshot);
    const item = (snap?.[spec.target] as { id: number; title?: string; kind?: string }[] | undefined)?.find((i) => i.id === input.targetId);
    if (!item) throw new HttpError(409, "That item is no longer on the latest update from your computer. Refresh and try again.", "stale_item");
    label = `${spec.label}: ${(item.title ?? `${item.kind} run #${item.id}`).slice(0, 120)}`;
  }

  const params = { ...(input.targetId ? { id: input.targetId } : {}), ...(input.note ? { note: input.note } : {}) };
  const open = await prisma.automationCommand.findMany({ where: { linkId: link.id, status: { in: ["QUEUED", "SENT"] } }, select: commandSelect });
  const same = open.find((c) => c.action === input.action && JSON.stringify(c.params) === JSON.stringify(params));
  if (same) return res.json({ command: same, duplicate: true });
  if (open.length >= MAX_OPEN_COMMANDS) throw new HttpError(429, "Too many actions are waiting for your computer. Wait for it to catch up.", "queue_full");

  const command = await prisma.automationCommand.create({
    data: { linkId: link.id, businessId, action: input.action, params, label, requestedById: req.auth!.user.id },
    select: commandSelect,
  });
  await audit(req, "automation.command", { businessId, targetType: "automation_command", targetId: command.id, metadata: { action: input.action, ...params } });
  res.status(201).json({ command });
});
