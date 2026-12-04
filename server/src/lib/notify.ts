import type { NotificationType } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

export type NewNotification = { userId: string; businessId?: string | null; type: NotificationType; title: string; body?: string | null; link?: string | null };

// Security alerts can't be muted: a person must always hear about a sign-in they didn't make.
export const ALWAYS_ON: NotificationType[] = ["SUSPICIOUS_LOGIN"];

/** Creates in-app notifications, skipping anyone who has turned that type off. */
export async function notify(rows: NewNotification[]) {
  if (!rows.length) return 0;
  const muted = await prisma.notificationPreference.findMany({
    where: { inApp: false, type: { in: [...new Set(rows.map((r) => r.type))].filter((t) => !ALWAYS_ON.includes(t)) }, userId: { in: [...new Set(rows.map((r) => r.userId))] } },
    select: { userId: true, type: true },
  });
  const skip = new Set(muted.map((m) => `${m.userId}:${m.type}`));
  const data = rows.filter((r) => !skip.has(`${r.userId}:${r.type}`));
  if (!data.length) return 0;
  const { count } = await prisma.notification.createMany({ data });
  return count;
}
