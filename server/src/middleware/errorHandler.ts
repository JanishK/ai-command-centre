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
  // Client errors raised by Express middleware (body too large, missing static
  // file, bad encoding) carry their own 4xx status. Keep it, with a fixed message.
  const status = err && typeof err === "object" ? Number((err as { status?: unknown; statusCode?: unknown }).status ?? (err as { statusCode?: unknown }).statusCode) : NaN;
  if (status >= 400 && status < 500) {
    const known: Record<number, [string, string]> = {
      404: ["not_found", "Not found"],
      413: ["too_large", "Request is too large"],
      415: ["unsupported_type", "Unsupported content type"],
    };
    const [code, message] = known[status] ?? ["bad_request", "Bad request"];
    return res.status(status).json({ error: { code, message } });
  }
  // Unknown errors: log server-side, return a generic message (no stack traces to clients).
  console.error(`[${req.method} ${req.path}]`, err);
  res.status(500).json({ error: { code: "internal", message: isProd ? "Something went wrong" : String((err as Error)?.message ?? err) } });
}
