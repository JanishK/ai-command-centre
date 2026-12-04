import { tmpdir } from "node:os";
import { join } from "node:path";
import { TEST_DATABASE_URL } from "./env.js";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
process.env.STORAGE_DIR = join(tmpdir(), "cc-test-storage");
process.env.APP_ORIGIN = "http://localhost:5173";
process.env.ANTHROPIC_API_KEY = "";
process.env.GOOGLE_CLIENT_ID = "test-google-client";
process.env.GOOGLE_CLIENT_SECRET = "test-google-secret";
process.env.MICROSOFT_CLIENT_ID = "test-ms-client";
process.env.MICROSOFT_CLIENT_SECRET = "test-ms-secret";
process.env.EMAIL_SYNC_MINUTES = "0";
