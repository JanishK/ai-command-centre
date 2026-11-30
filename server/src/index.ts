import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { prisma } from "./lib/prisma.js";

const app = createApp();
const server = app.listen(env.PORT, "127.0.0.1", () => {
  console.log(`API listening on http://127.0.0.1:${env.PORT} (${env.NODE_ENV})`);
  if (!env.ANTHROPIC_API_KEY) console.log("Claude is not configured (ANTHROPIC_API_KEY empty): AI briefing will show setup steps.");
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => prisma.$disconnect().finally(() => process.exit(0)));
  });
}
