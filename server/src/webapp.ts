import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import express, { type Express } from "express";
import helmet from "helmet";
import { env } from "./config/env.js";

/**
 * Serves the built React app (web/dist) from the same origin as the API.
 * - Hashed assets are cached for a year; index.html is never cached.
 * - A strict CSP: only this origin's scripts, plus the one inline theme script
 *   in index.html, allowed by its SHA-256 hash (computed from the built file).
 * - Unknown non-API paths fall back to index.html for client-side routing.
 */
export function serveWebApp(app: Express, dir: string) {
  const root = resolve(dir);
  const indexHtml = readFileSync(join(root, "index.html"), "utf8");
  const inlineHashes = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`);

  // Cloudflare Turnstile (bot check) loads a script and an iframe from its own origin, only when configured.
  const turnstile = env.TURNSTILE_SECRET_KEY ? ["https://challenges.cloudflare.com"] : [];
  app.use(helmet.contentSecurityPolicy({
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", ...inlineHashes, ...turnstile],
      // No 'unsafe-inline': React sets style props through the DOM (CSSOM), which CSP
      // doesn't restrict, and the app has no inline <style> or style="" markup.
      styleSrc: ["'self'", ...turnstile],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      frameSrc: ["'self'", ...turnstile],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: [],
    },
  }));
  app.use("/assets", express.static(join(root, "assets"), { immutable: true, maxAge: "365d", index: false, fallthrough: false }));
  app.use(express.static(root, { index: false, maxAge: "1h" }));
  app.get(/^(?!\/api(\/|$)).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(indexHtml);
  });
}
