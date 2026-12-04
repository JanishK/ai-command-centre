import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";

const skip = () => env.NODE_ENV === "test";
const message = { error: { code: "rate_limited", message: "Too many attempts. Please wait and try again." } };

// Per-IP limits on credential endpoints. Per-account lockout lives in the auth service.
// New accounts: 5 per hour per IP, so scripts can't mass-create accounts.
export const registerLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false, skip, message });
export const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false, skip, message });
export const mfaLimiter = rateLimit({ windowMs: 5 * 60_000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, skip, message });
export const apiLimiter = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false, skip, message });
export const aiLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, skip, message });
