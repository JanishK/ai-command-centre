import { env } from "../config/env.js";
import { HttpError } from "./errors.js";

/**
 * Bot protection for sign-up and sign-in.
 * - Honeypot: the forms carry a hidden "website" field that people never see or
 *   fill in. Anything in it means an automated form-filler.
 * - Cloudflare Turnstile (optional, free): when TURNSTILE_SECRET_KEY is set, the
 *   browser must present a fresh Turnstile token, checked with Cloudflare.
 * Rate limits and account lockout sit on top of this.
 */
export async function checkHuman(body: unknown, ip: string) {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.website === "string" && b.website.trim() !== "") throw new HttpError(400, "Something went wrong. Please try again.", "bot_suspected");
  if (!env.TURNSTILE_SECRET_KEY) return;
  const token = typeof b.turnstileToken === "string" ? b.turnstileToken : "";
  if (!token || token.length > 2048) throw new HttpError(400, "Please complete the check that you're human.", "captcha_required");
  let ok = false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(8000),
    });
    ok = r.ok && ((await r.json()) as { success?: boolean }).success === true;
  } catch {
    throw new HttpError(503, "The human check couldn't be completed. Try again in a moment.", "captcha_unavailable");
  }
  if (!ok) throw new HttpError(400, "The human check failed. Please try again.", "captcha_failed");
}
