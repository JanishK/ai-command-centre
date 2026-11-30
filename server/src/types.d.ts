import type { Session, User, Membership, Business } from "./generated/prisma/client.js";

declare global {
  namespace Express {
    interface Request {
      auth?: { user: User; session: Session };
      membership?: Membership & { business: Business };
    }
  }
}
export {};
