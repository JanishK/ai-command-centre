import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { parse, parsePatch } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { accountFor } from "../email/access.js";
import { sendEventReminders, syncCalendar } from "./sync.js";

export const calendarRouter = Router();
const DAY = 86_400_000;

const select = {
  id: true, title: true, description: true, location: true, startsAt: true, endsAt: true, allDay: true, isImportant: true, provider: true, htmlLink: true,
  emailAccountId: true, businessId: true, createdAt: true,
  business: { select: { name: true, brandColor: true, isDemo: true } }, emailAccount: { select: { address: true } },
} as const;

// GET /calendar/events?from=&to=&businessId=  (max 400 days)
calendarRouter.get("/calendar/events", async (req, res) => {
  const q = parse(z.object({ businessId: z.string().optional(), from: z.coerce.date(), to: z.coerce.date(), important: z.enum(["1"]).optional() }), req.query);
  if (q.to <= q.from || q.to.getTime() - q.from.getTime() > 400 * DAY) throw new HttpError(400, "Choose a date range of up to 400 days.", "bad_range");
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  await sendEventReminders().catch(() => undefined);
  const events = await prisma.calendarEvent.findMany({
    // Overlapping the range, so multi-day events show on every day they cover.
    where: { businessId: { in: ids }, startsAt: { lt: q.to }, endsAt: { gt: q.from }, ...(q.important ? { isImportant: true } : {}) },
    orderBy: { startsAt: "asc" }, take: 1000, select,
  });
  const calendars = await prisma.emailAccount.findMany({ where: { businessId: { in: ids }, canReadCalendar: true }, select: { id: true, address: true, provider: true, calendarSyncedAt: true, calendarError: true, businessId: true } });
  res.json({ events, calendars });
});

const EventInput = z.object({
  title: z.string().trim().min(1, "Title is required").max(300),
  description: z.string().trim().max(5000).optional().nullable().transform((v) => v || null),
  location: z.string().trim().max(300).optional().nullable().transform((v) => v || null),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  allDay: z.boolean().default(false),
  isImportant: z.boolean().default(false),
});
const checkTimes = (startsAt: Date, endsAt: Date) => {
  if (endsAt < startsAt) throw new HttpError(400, "The end can't be before the start.", "bad_times");
  if (endsAt.getTime() - startsAt.getTime() > 60 * DAY) throw new HttpError(400, "Events can last up to 60 days.", "bad_times");
};

calendarRouter.post("/businesses/:businessId/calendar/events", requireBusinessRole("MEMBER"), async (req, res) => {
  const d = parse(EventInput, req.body);
  checkTimes(d.startsAt, d.endsAt);
  const businessId = req.membership!.businessId;
  const ev = await prisma.calendarEvent.create({ data: { ...d, businessId, createdById: req.auth!.user.id }, select });
  await audit(req, "calendar.create", { businessId, targetType: "calendar_event", targetId: ev.id });
  res.status(201).json({ event: ev });
});

// Synced events are read-only here: they belong to the Google/Microsoft calendar.
async function ownEvent(businessId: string, id: string) {
  const ev = await prisma.calendarEvent.findFirst({ where: { id, businessId } });
  if (!ev) throw notFound("Event not found");
  return ev;
}

calendarRouter.patch("/businesses/:businessId/calendar/events/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const ev = await ownEvent(req.membership!.businessId, String(req.params.id));
  const d = parsePatch(EventInput, req.body);
  if (ev.emailAccountId) {
    // Only the local "important" flag can be changed on a synced event.
    const keys = Object.keys(d).filter((k) => d[k as keyof typeof d] !== undefined);
    if (keys.some((k) => k !== "isImportant")) throw new HttpError(400, "This event comes from a connected calendar. Change it there; it will update here on the next sync.", "synced_event");
  }
  checkTimes(d.startsAt ?? ev.startsAt, d.endsAt ?? ev.endsAt);
  const moved = d.startsAt && d.startsAt.getTime() !== ev.startsAt.getTime();
  res.json({ event: await prisma.calendarEvent.update({ where: { id: ev.id }, data: { ...d, ...(moved || d.isImportant ? { remindedAt: null } : {}) }, select }) });
});

calendarRouter.delete("/businesses/:businessId/calendar/events/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const ev = await ownEvent(req.membership!.businessId, String(req.params.id));
  if (ev.emailAccountId) throw new HttpError(400, "This event comes from a connected calendar. Delete it there.", "synced_event");
  await prisma.calendarEvent.delete({ where: { id: ev.id } });
  await audit(req, "calendar.delete", { businessId: ev.businessId, targetType: "calendar_event", targetId: ev.id, metadata: { title: ev.title.slice(0, 100) } });
  res.json({ ok: true });
});

calendarRouter.post("/email/accounts/:accountId/calendar/sync", async (req, res) => {
  const account = await accountFor(req.auth!.user.id, String(req.params.accountId), "MEMBER");
  if (!account.canReadCalendar) throw new HttpError(400, "Calendar access isn't turned on for this account.", "calendar_not_enabled");
  try {
    res.json(await syncCalendar(account.id));
  } catch (e) {
    throw new HttpError(502, `Calendar sync failed: ${e instanceof Error ? e.message.slice(0, 200) : "unknown error"}`, "sync_failed");
  }
});

// Stop mirroring a calendar: removes its events here. (Revoking the scope itself is done at the provider.)
calendarRouter.delete("/email/accounts/:accountId/calendar", async (req, res) => {
  const account = await accountFor(req.auth!.user.id, String(req.params.accountId), "ADMIN");
  const [{ count }] = await prisma.$transaction([
    prisma.calendarEvent.deleteMany({ where: { emailAccountId: account.id } }),
    prisma.emailAccount.update({ where: { id: account.id }, data: { canReadCalendar: false, calendarSyncedAt: null, calendarError: null } }),
    // Forget the calendar scope so reconnecting the mailbox doesn't silently turn it back on.
    prisma.integration.update({ where: { id: account.integrationId }, data: { scopes: account.integration.scopes.split(" ").filter((s) => !/calendar/i.test(s)).join(" ") } }),
  ]);
  await audit(req, "calendar.disable", { businessId: account.businessId, targetType: "email_account", targetId: account.id, metadata: { deleted: count } });
  res.json({ ok: true, deleted: count });
});
