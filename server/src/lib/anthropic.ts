import Anthropic from "@anthropic-ai/sdk";
import { env } from "../config/env.js";
import { HttpError } from "./errors.js";

// Single place that constructs the Claude client. Tests replace it with a fake.
let client: Anthropic | null = null;

export function getClaude(): Anthropic {
  if (!env.ANTHROPIC_API_KEY && !client) {
    throw new HttpError(503, "Claude isn't configured yet. Add ANTHROPIC_API_KEY to the server's environment and redeploy. See Integrations for steps.", "ai_not_configured");
  }
  return (client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }));
}

export function setClaudeForTests(fake: unknown) {
  client = fake as Anthropic;
}

export const aiConfigured = () => !!env.ANTHROPIC_API_KEY || client !== null;

/** Maps SDK errors to user-facing HTTP errors. */
export function toHttpError(e: unknown): unknown {
  if (e instanceof HttpError) return e;
  if (e instanceof Anthropic.AuthenticationError) return new HttpError(502, "Anthropic rejected the API key. Check ANTHROPIC_API_KEY.", "ai_auth");
  if (e instanceof Anthropic.RateLimitError) return new HttpError(429, "Claude is rate limited right now. Try again shortly.", "ai_rate_limited");
  if (e instanceof Anthropic.APIError) return new HttpError(502, `Claude request failed (${e.status ?? "network"}).`, "ai_error");
  return e;
}

/**
 * Wraps untrusted text so it can't close its own delimiter. Anything inside is
 * data; the system prompt says so explicitly.
 */
export function fence(tag: string, text: string) {
  const safe = text.replace(new RegExp(`</?${tag}`, "gi"), (m) => m.replace("<", "&lt;"));
  return `<${tag}>\n${safe}\n</${tag}>`;
}
