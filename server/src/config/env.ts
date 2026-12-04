import { z } from "zod";

// Validated once at boot. The process refuses to start with missing/weak config
// rather than running in a half-secure state.
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  // 127.0.0.1 for local development; 0.0.0.0 inside a container behind the host's HTTPS proxy.
  HOST: z.string().min(1).default("127.0.0.1"),
  // Folder with the built web app (web/dist). When set, the API also serves the
  // site, so the browser sees one origin and cookies stay first-party.
  WEB_DIST: z.string().optional().default(""),
  APP_ORIGIN: z.string().url().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  ENCRYPTION_KEY: z
    .string()
    .min(1, "ENCRYPTION_KEY is required (see .env.example)")
    .refine((v) => Buffer.from(v, "base64").length === 32, "ENCRYPTION_KEY must be 32 bytes, base64-encoded"),
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  MICROSOFT_CLIENT_ID: z.string().optional().default(""),
  MICROSOFT_CLIENT_SECRET: z.string().optional().default(""),
  MICROSOFT_TENANT_ID: z.string().regex(/^[\w.-]+$/).optional().default("common"),
  // How often connected mailboxes are synced in the background (0 = off).
  EMAIL_SYNC_MINUTES: z.coerce.number().int().min(0).max(1440).default(5),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(""),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(""),
  WHATSAPP_APP_SECRET: z.string().optional().default(""),
  WHATSAPP_VERIFY_TOKEN: z.string().optional().default(""),
  // Private folder for uploaded documents (encrypted at rest). Never served as static files.
  STORAGE_DIR: z.string().min(1).optional().default("./storage"),
  // "disk" (STORAGE_DIR on a persistent volume) or "database" (encrypted bytes in Postgres, for hosts with no persistent disk).
  STORAGE_DRIVER: z.enum(["disk", "database"]).optional().default("disk"),
  // Document storage allowance per business, in MB. Keep it well under the database size on small plans.
  DOCUMENT_QUOTA_MB: z.coerce.number().int().min(10).max(1024 * 100).default(1024),
  // Cloudflare Turnstile bot check on sign-up and sign-in (optional; both keys from the Cloudflare dashboard).
  TURNSTILE_SITE_KEY: z.string().max(200).optional().default(""),
  TURNSTILE_SECRET_KEY: z.string().max(200).optional().default(""),
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).optional().default("v23.0"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";

// Production must run on HTTPS: the session cookie is Secure and passkeys need it.
if (isProd && !env.APP_ORIGIN.startsWith("https://")) {
  console.error("Invalid environment configuration:\n  - APP_ORIGIN must be an https:// address in production");
  process.exit(1);
}
