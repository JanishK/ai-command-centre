import rateLimit from "express-rate-limit";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env, isProd } from "./config/env.js";
import { loadSession, requireAuth } from "./middleware/session.js";
import { csrfGuard } from "./middleware/csrf.js";
import { apiLimiter } from "./middleware/rateLimit.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./lib/errors.js";
import { authRouter } from "./modules/auth/routes.js";
import { securityRouter } from "./modules/security/routes.js";
import { businessesRouter } from "./modules/businesses/routes.js";
import { dashboardRouter } from "./modules/dashboard/routes.js";
import { tasksRouter } from "./modules/tasks/routes.js";
import { integrationsRouter } from "./modules/integrations/routes.js";
import { demoRouter } from "./modules/demo/routes.js";
import { aiRouter } from "./modules/ai/routes.js";
import { emailRouter } from "./modules/email/routes.js";
import { approvalsRouter } from "./modules/approvals/routes.js";
import { assistantRouter } from "./modules/assistant/routes.js";
import { passkeysRouter } from "./modules/auth/passkeys.js";
import { financeRouter } from "./modules/finance/routes.js";
import { calendarRouter } from "./modules/calendar/routes.js";
import { documentsRouter } from "./modules/documents/routes.js";
import { whatsappRouter } from "./modules/whatsapp/routes.js";
import { teamRouter } from "./modules/team/routes.js";
import { whatsappWebhook } from "./modules/whatsapp/webhook.js";
import { automationAgentRouter, automationRouter } from "./modules/automation/routes.js";
import { storeRouter } from "./modules/store/routes.js";

import { serveWebApp } from "./webapp.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Behind a reverse proxy / load balancer in production, trust exactly one hop
  // so req.ip is the client address (used for rate limits and login history).
  app.set("trust proxy", isProd ? 1 : false);

  // The API answers with data only, so its CSP allows nothing. The web app (if
  // served from here) gets its own policy in serveWebApp.
  app.use(helmet({ contentSecurityPolicy: false, hsts: isProd ? { maxAge: 31_536_000, includeSubDomains: true } : false }));
  // Turn off browser features the app never uses; passkeys stay allowed on this origin.
  app.use((_req, res, next) => {
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=(), publickey-credentials-get=(self), publickey-credentials-create=(self)");
    next();
  });
  app.use("/api", helmet.contentSecurityPolicy({ useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }));
  app.use(cors({ origin: env.APP_ORIGIN, credentials: true }));
  // Meta's webhook needs the raw body for signature checks and has no session, so it sits before the JSON parser and CSRF guard.
  app.use("/api/whatsapp/webhook", rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: "draft-7", legacyHeaders: false }), whatsappWebhook);
  // The Shorts Factory computer authenticates with a bearer sync token, never cookies, so it sits before the CSRF guard.
  app.use("/api/automation", automationAgentRouter);
  // CSV statement imports carry the file as JSON text; only those routes get a larger limit.
  app.use(/^\/api\/businesses\/[^/]+\/imports/, express.json({ limit: "3mb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use("/api", apiLimiter, csrfGuard, loadSession);
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRouter);
  app.use("/api/auth", passkeysRouter);
  app.use("/api/security", requireAuth, securityRouter);
  app.use("/api/businesses", requireAuth, businessesRouter);
  app.use("/api/dashboard", requireAuth, dashboardRouter);
  app.use("/api/integrations", requireAuth, integrationsRouter);
  app.use("/api/demo", requireAuth, demoRouter);
  app.use("/api/ai", requireAuth, aiRouter);
  app.use("/api/approvals", requireAuth, approvalsRouter);
  app.use("/api/assistant", requireAuth, assistantRouter);
  app.use("/api", requireAuth, financeRouter);
  app.use("/api", requireAuth, calendarRouter);
  app.use("/api", requireAuth, documentsRouter);
  app.use("/api", requireAuth, whatsappRouter);
  app.use("/api", requireAuth, teamRouter);
  app.use("/api", requireAuth, emailRouter);
  app.use("/api", requireAuth, tasksRouter);
  app.use("/api", requireAuth, automationRouter);
  app.use("/api", requireAuth, storeRouter);

  app.use("/api", (_req, _res, next) => next(notFound("Unknown endpoint")));
  if (env.WEB_DIST) serveWebApp(app, env.WEB_DIST);
  app.use(errorHandler);
  return app;
}
