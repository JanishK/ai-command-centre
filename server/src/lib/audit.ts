import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

export async function audit(
  req: Request | null,
  action: string,
  opts: { userId?: string | null; businessId?: string | null; targetType?: string; targetId?: string; metadata?: Prisma.InputJsonValue } = {},
) {
  await prisma.auditLog.create({
    data: {
      action,
      userId: opts.userId ?? req?.auth?.user.id ?? null,
      businessId: opts.businessId ?? null,
      targetType: opts.targetType,
      targetId: opts.targetId,
      metadata: opts.metadata,
      ipAddress: req ? clientIp(req) : null,
      userAgent: req?.get("user-agent")?.slice(0, 300) ?? null,
    },
  });
}

export function clientIp(req: Request): string {
  return req.ip ?? "unknown";
}
