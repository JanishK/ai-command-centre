import type { NextFunction, Request, Response } from "express";
import { env, isProd } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { randomToken, sha256 } from "../lib/crypto.js";
import { HttpError, unauthorized } from "../lib/errors.js";
import { clientIp } from "../lib/audit.js";

// Opaque, server-side sessions. The cookie holds a random token; the DB holds
// only its SHA-256, so a database leak doesn't yield usable sessions.
// __Host- prefix (prod) forces Secure, Path=/ and no Domain.
export const SESSION_COOKIE = isProd ? "__Host-cc_session" : "cc_session";

const idleMs = () => env.SESSION_IDLE_MINUTES * 60_000;
const absoluteMs = () => env.SESSION_ABSOLUTE_HOURS * 3_600_000;

export async function createSession(req: Request, res: Response, userId: string, mfaVerified: boolean) {
  const token = randomToken();
  // While awaiting MFA the session only lives 10 minutes.
  const ttl = mfaVerified ? absoluteMs() : 10 * 60_000;
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      mfaVerified,
      ipAddress: clientIp(req),
      userAgent: req.get("user-agent")?.slice(0, 300),
      deviceLabel: describeDevice(req.get("user-agent")),
      expiresAt: new Date(Date.now() + ttl),
    },
  });
  if (isNativeClient(req)) res.setHeader(TOKEN_HEADER, token);
  else setCookie(res, token, ttl);
  return session;
}

// The iOS app can't use a browser cookie, so it gets the same opaque session
// token in a response header and sends it back as `Authorization: Bearer`.
// Tokens are only handed out to requests that carry no Origin header: browsers
// always send Origin on POST, so a script in a web page can't obtain a bearer
// token and the web app keeps its httpOnly cookie. Bearer requests can't be
// forged cross-site (nothing is attached automatically), and the CSRF header
// check still applies to them.
export const TOKEN_HEADER = "x-session-token";
export function isNativeClient(req: Request) {
  return req.get("x-client") === "command-centre-ios" && !req.get("origin");
}
function bearerToken(req: Request) {
  const h = req.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : undefined;
}

export function setCookie(res: Response, token: string, maxAgeMs: number) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "strict",
    path: "/",
    maxAge: maxAgeMs,
  });
}

export function clearCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: isProd, sameSite: "strict", path: "/" });
}

/** Loads the session if present. Never throws for missing/expired sessions. */
export async function loadSession(req: Request, res: Response, next: NextFunction) {
  try {
    const cookie = req.cookies?.[SESSION_COOKIE];
    // Bearer is accepted only without an Origin header, i.e. not from a browser page.
    const token = typeof cookie === "string" ? cookie : !req.get("origin") ? bearerToken(req) : undefined;
    if (typeof token !== "string" || token.length < 20) return next();
    const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    const now = Date.now();
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt.getTime() <= now ||
      (session.mfaVerified && now - session.lastSeenAt.getTime() > idleMs())
    ) {
      clearCookie(res);
      return next();
    }
    // Sessions created before a password change are invalid.
    if (session.createdAt < session.user.passwordChangedAt) {
      clearCookie(res);
      return next();
    }
    if (now - session.lastSeenAt.getTime() > 60_000) {
      await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    }
    const { user, ...rest } = session;
    req.auth = { user, session: rest };
    next();
  } catch (e) {
    next(e);
  }
}

/** Requires a fully authenticated session (all required factors passed). */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth || !req.auth.session.mfaVerified) return next(unauthorized());
  next();
}

/** Requires a session that has passed password but is waiting for MFA. */
export function requirePendingMfa(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth || req.auth.session.mfaVerified) return next(unauthorized("No sign-in is waiting for a code"));
  // A pending session can't keep guessing codes once the account is locked.
  if (req.auth.user.lockedUntil && req.auth.user.lockedUntil > new Date()) return next(new HttpError(423, "Too many failed attempts. This account is locked for a few minutes.", "locked"));
  next();
}

export function describeDevice(ua?: string): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Unknown OS";
  return `${browser} on ${os}`;
}
