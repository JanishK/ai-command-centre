import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../lib/errors.js";
import { isProd } from "../config/env.js";

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "bad_json", message: "Request body is not valid JSON" } });
  }
  // Unknown errors: log server-side, return a generic message (no stack traces to clients).
  console.error(`[${req.method} ${req.path}]`, err);
  res.status(500).json({ error: { code: "internal", message: isProd ? "Something went wrong" : String((err as Error)?.message ?? err) } });
}
