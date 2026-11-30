import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { forbidden } from "../lib/errors.js";

// CSRF defence in depth for cookie-authenticated requests:
//  1. Session cookie is SameSite=Strict.
//  2. State-changing requests must carry a custom header, which a cross-site
//     form can't set and which forces a CORS preflight (CORS only allows APP_ORIGIN).
//  3. If an Origin header is present it must equal APP_ORIGIN.
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next();
  if (req.get("x-requested-with") !== "command-centre") return next(forbidden("Missing request header"));
  const origin = req.get("origin");
  if (origin && origin !== env.APP_ORIGIN) return next(forbidden("Cross-origin request blocked"));
  next();
}
