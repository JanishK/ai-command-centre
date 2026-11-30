import type { NextFunction, Request, Response } from "express";
import type { Role } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { forbidden, notFound } from "../lib/errors.js";

const RANK: Record<Role, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };

/**
 * Tenant isolation gate. Resolves :businessId against the caller's memberships.
 * A business the caller isn't a member of returns 404 (not 403), so IDs can't
 * be probed. Downstream handlers MUST scope queries by req.membership.businessId.
 */
export function requireBusinessRole(minRole: Role = "VIEWER") {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const businessId = req.params.businessId;
      if (!req.auth || typeof businessId !== "string") return next(notFound());
      const membership = await prisma.membership.findUnique({
        where: { userId_businessId: { userId: req.auth.user.id, businessId } },
        include: { business: true },
      });
      if (!membership || membership.business.archivedAt) return next(notFound("Business not found"));
      if (RANK[membership.role] < RANK[minRole]) return next(forbidden());
      req.membership = membership;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export const hasRole = (role: Role, min: Role) => RANK[role] >= RANK[min];
