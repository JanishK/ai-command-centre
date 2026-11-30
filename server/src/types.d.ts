import type { Session, User, Membership, Business } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      auth?: { user: User; session: Session };
      membership?: Membership & { business: Business };
    }
  }
}
export {};
