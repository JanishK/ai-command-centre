import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { prisma } from "./lib/prisma.js";
import { syncAllConnected } from "./modules/email/sync.js";
import { sendEventReminders, syncAllCalendars } from "./modules/calendar/sync.js";

const app = createApp();
const server = app.listen(env.PORT, env.HOST, () => {
  console.log(`API listening on http://${env.HOST}:${env.PORT} (${env.NODE_ENV})${env.WEB_DIST ? ", serving the web app" : ""}`);
  if (!env.ANTHROPIC_API_KEY) console.log("Claude is not configured (ANTHROPIC_API_KEY empty): AI briefing will show setup steps.");
});

// Background mailbox sync (read-only). A job queue replaces this when running more than one instance.
if (env.EMAIL_SYNC_MINUTES > 0) {
  setInterval(() => void syncAllConnected(), env.EMAIL_SYNC_MINUTES * 60_000).unref();
  setInterval(() => void syncAllCalendars(), Math.max(env.EMAIL_SYNC_MINUTES, 15) * 60_000).unref();
}
// Reminders for important calendar events in the next 24 hours.
setInterval(() => void sendEventReminders().catch(() => undefined), 10 * 60_000).unref();

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => prisma.$disconnect().finally(() => process.exit(0)));
  });
}
