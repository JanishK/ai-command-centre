import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { notify, type NewNotification } from "../../lib/notify.js";
import type { Snapshot } from "./schema.js";

// A queued action the computer hasn't collected in this long is dropped rather than
// run late (for example "approve" a day after the owner changed their mind).
export const QUEUE_TTL_MS = 24 * 60 * 60_000;
// Collected but no result reported in this long: the computer probably restarted mid-way.
export const RESULT_TTL_MS = 30 * 60_000;
// The computer syncs every minute; past this it is shown as offline.
export const OFFLINE_AFTER_MS = 10 * 60_000;
export const MAX_OPEN_COMMANDS = 20;
const MAX_NOTIFICATIONS_PER_SYNC = 5;

/** Marks stale commands expired so they are never sent late. */
export async function expireCommands(linkId: string, now = new Date()) {
  await prisma.automationCommand.updateMany({
    where: { linkId, status: "QUEUED", createdAt: { lt: new Date(now.getTime() - QUEUE_TTL_MS) } },
    data: { status: "EXPIRED", finishedAt: now, resultMessage: "Not collected within 24 hours (was the computer off?)" },
  });
  await prisma.automationCommand.updateMany({
    where: { linkId, status: "SENT", sentAt: { lt: new Date(now.getTime() - RESULT_TTL_MS) } },
    data: { status: "EXPIRED", finishedAt: now, resultMessage: "No result came back from the computer" },
  });
}

/**
 * New things worth a notification: videos newly waiting for approval and new alerts.
 * The first sync only records the state, so linking doesn't flood the bell with old items.
 */
export function diffForNotifications(prev: Snapshot | null, next: Snapshot) {
  if (!prev) return { videos: [], alerts: [] };
  const seenVideos = new Set(prev.awaiting.map((v) => v.id));
  const seenAlerts = new Set(prev.alerts.map((a) => `${a.at}|${a.text}`));
  return {
    videos: next.awaiting.filter((v) => !seenVideos.has(v.id)),
    alerts: next.alerts.filter((a) => !seenAlerts.has(`${a.at}|${a.text}`)),
  };
}

export async function notifyChanges(businessId: string, prev: Snapshot | null, next: Snapshot) {
  const { videos, alerts } = diffForNotifications(prev, next);
  if (!videos.length && !alerts.length) return 0;
  const admins = await prisma.membership.findMany({ where: { businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
  const link = `/businesses/${businessId}#youtube`;
  const items: Omit<NewNotification, "userId">[] = [
    ...videos.map((v) => ({ businessId, type: "APPROVAL_WAITING" as const, title: "New Short ready for your approval", body: v.title, link })),
    ...alerts.map((a) => ({ businessId, type: "SYSTEM" as const, title: "Shorts Factory problem", body: a.text, link })),
  ].slice(0, MAX_NOTIFICATIONS_PER_SYNC);
  return notify(admins.flatMap((m) => items.map((i) => ({ ...i, userId: m.userId }))));
}

export function asSnapshot(value: Prisma.JsonValue | null): Snapshot | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as unknown as Snapshot) : null;
}
