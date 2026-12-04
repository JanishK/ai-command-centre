import { prisma } from "../../lib/prisma.js";
import { getAccessToken } from "../email/oauth.js";
import { providerFetch, ProviderError } from "../email/providers/http.js";
import { notify } from "../../lib/notify.js";

// Read-only calendar sync from Google Calendar and Microsoft Graph. Events are
// mirrored into CalendarEvent for a rolling window and are never written back.

const DAY = 86_400_000;
export const WINDOW = { pastDays: 30, futureDays: 120 };

export interface NormalizedEvent {
  providerEventId: string; title: string; description: string | null; location: string | null;
  startsAt: Date; endsAt: Date; allDay: boolean; htmlLink: string | null;
}

const clip = (s: string | null | undefined, n: number) => (s ? s.replace(/\s+\n/g, "\n").slice(0, n) : null);

interface GoogleEvent {
  id: string; status?: string; summary?: string; description?: string; location?: string; htmlLink?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
}
export function parseGoogleEvent(e: GoogleEvent): NormalizedEvent | null {
  if (e.status === "cancelled" || !e.start || !e.end) return null;
  const allDay = !e.start.dateTime && !!e.start.date;
  const startsAt = new Date(e.start.dateTime ?? `${e.start.date}T00:00:00Z`);
  const endsAt = new Date(e.end.dateTime ?? `${e.end.date}T00:00:00Z`);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  return { providerEventId: e.id, title: clip(e.summary, 300) || "(No title)", description: clip(e.description, 5000), location: clip(e.location, 300), startsAt, endsAt, allDay, htmlLink: e.htmlLink?.startsWith("https://") ? e.htmlLink : null };
}

interface GraphEvent {
  id: string; subject?: string; bodyPreview?: string; isAllDay?: boolean; isCancelled?: boolean; webLink?: string;
  location?: { displayName?: string }; start?: { dateTime: string; timeZone?: string }; end?: { dateTime: string; timeZone?: string };
}
export function parseGraphEvent(e: GraphEvent): NormalizedEvent | null {
  if (e.isCancelled || !e.start || !e.end) return null;
  // We ask Graph for UTC (Prefer: outlook.timezone="UTC"), which returns times without an offset.
  const utc = (s: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
  const startsAt = utc(e.start.dateTime), endsAt = utc(e.end.dateTime);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  return { providerEventId: e.id, title: clip(e.subject, 300) || "(No title)", description: clip(e.bodyPreview, 5000), location: clip(e.location?.displayName, 300), startsAt, endsAt, allDay: !!e.isAllDay, htmlLink: e.webLink?.startsWith("https://") ? e.webLink : null };
}

async function fetchGoogle(token: string, from: Date, to: Date) {
  const out: NormalizedEvent[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 10; i++) {
    const qs = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250" });
    if (pageToken) qs.set("pageToken", pageToken);
    const r = await providerFetch<{ items?: GoogleEvent[]; nextPageToken?: string }>(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${qs}`, { token });
    for (const e of r.items ?? []) { const n = parseGoogleEvent(e); if (n) out.push(n); }
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return out;
}

async function fetchGraph(token: string, from: Date, to: Date) {
  const out: NormalizedEvent[] = [];
  let url: string | undefined = `https://graph.microsoft.com/v1.0/me/calendarView?${new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: "100", $select: "id,subject,bodyPreview,isAllDay,isCancelled,webLink,location,start,end" })}`;
  for (let i = 0; i < 10 && url; i++) {
    const r: { value?: GraphEvent[]; "@odata.nextLink"?: string } = await providerFetch(url, { token, headers: { Prefer: 'outlook.timezone="UTC"' } });
    for (const e of r.value ?? []) { const n = parseGraphEvent(e); if (n) out.push(n); }
    url = r["@odata.nextLink"]?.startsWith("https://graph.microsoft.com/") ? r["@odata.nextLink"] : undefined;
  }
  return out;
}

/** Replaces this account's mirrored events inside the sync window with the provider's current list. */
export async function syncCalendar(emailAccountId: string) {
  const account = await prisma.emailAccount.findUnique({ where: { id: emailAccountId }, include: { integration: true } });
  if (!account || !account.canReadCalendar || account.integration.status !== "CONNECTED" || (account.provider !== "GOOGLE" && account.provider !== "MICROSOFT")) return { synced: 0 };
  const from = new Date(Date.now() - WINDOW.pastDays * DAY), to = new Date(Date.now() + WINDOW.futureDays * DAY);
  try {
    const token = await getAccessToken(account.integration);
    const events = account.provider === "GOOGLE" ? await fetchGoogle(token, from, to) : await fetchGraph(token, from, to);
    await applyEvents(account.id, account.businessId, account.provider, events, from, to);
    await prisma.emailAccount.update({ where: { id: account.id }, data: { calendarSyncedAt: new Date(), calendarError: null } });
    return { synced: events.length };
  } catch (e) {
    const msg = e instanceof ProviderError && e.status === 403 ? "Calendar access was refused. Turn on calendar access again from Integrations." : e instanceof Error ? e.message.slice(0, 300) : "Sync failed";
    await prisma.emailAccount.update({ where: { id: account.id }, data: { calendarError: msg } });
    throw e;
  }
}

export async function applyEvents(emailAccountId: string, businessId: string, provider: "GOOGLE" | "MICROSOFT", events: NormalizedEvent[], from: Date, to: Date) {
  await prisma.$transaction(async (tx) => {
    for (const e of events) {
      const data = { title: e.title, description: e.description, location: e.location, startsAt: e.startsAt, endsAt: e.endsAt, allDay: e.allDay, htmlLink: e.htmlLink };
      await tx.calendarEvent.upsert({
        where: { emailAccountId_providerEventId: { emailAccountId, providerEventId: e.providerEventId } },
        create: { ...data, businessId, emailAccountId, provider, providerEventId: e.providerEventId },
        update: data,
      });
    }
    // Events deleted at the provider disappear here too (only within the window we fetched).
    await tx.calendarEvent.deleteMany({ where: { emailAccountId, startsAt: { gte: from, lt: to }, providerEventId: { notIn: events.map((e) => e.providerEventId) } } });
  });
}

export async function syncAllCalendars() {
  const accounts = await prisma.emailAccount.findMany({ where: { canReadCalendar: true, integration: { status: "CONNECTED" } }, select: { id: true } });
  for (const a of accounts) await syncCalendar(a.id).catch((e) => console.warn(`[calendar-sync] ${a.id}: ${e instanceof Error ? e.message : e}`));
}

/** Notifies owners and admins once about important events starting in the next 24 hours. */
export async function sendEventReminders() {
  const now = new Date();
  const due = await prisma.calendarEvent.findMany({ where: { isImportant: true, remindedAt: null, startsAt: { gte: now, lte: new Date(now.getTime() + DAY) } }, take: 200 });
  for (const ev of due) {
    const { count } = await prisma.calendarEvent.updateMany({ where: { id: ev.id, remindedAt: null }, data: { remindedAt: now } });
    if (!count) continue;
    const admins = await prisma.membership.findMany({ where: { businessId: ev.businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
    const when = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", ...(ev.allDay ? {} : { hour: "2-digit", minute: "2-digit" }), timeZone: "Europe/London" }).format(ev.startsAt);
    await notify(admins.map((a) => ({ userId: a.userId, businessId: ev.businessId, type: "DEADLINE" as const, title: `Coming up: ${ev.title.slice(0, 120)}`, body: when, link: `/calendar?date=${ev.startsAt.toISOString().slice(0, 10)}` })));
  }
  return due.length;
}
