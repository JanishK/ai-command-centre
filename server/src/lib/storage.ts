import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env.js";

// Private document storage on local disk. Each file is encrypted with
// AES-256-GCM under a key derived from ENCRYPTION_KEY (separate from the key
// used for tokens), stored under a random name outside any web root, and only
// ever read back through an authenticated, tenant-checked endpoint.
// Swap this module for S3/GCS with server-side KMS encryption in production.

const MAGIC = Buffer.from("CCD1");
const key = Buffer.from(hkdfSync("sha256", Buffer.from(env.ENCRYPTION_KEY, "base64"), Buffer.alloc(0), "command-centre/documents/v1", 32));
const root = () => path.resolve(env.STORAGE_DIR);

function fileFor(storageKey: string) {
  if (!/^[a-f0-9]{48}$/.test(storageKey)) throw new Error("Invalid storage key");
  return path.join(root(), storageKey.slice(0, 2), storageKey);
}

export async function putObject(data: Buffer): Promise<string> {
  const storageKey = randomBytes(24).toString("hex");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(storageKey)); // a file can't be swapped for another one on disk
  const ct = Buffer.concat([cipher.update(data), cipher.final()]);
  const file = fileFor(storageKey);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ct]), { mode: 0o600, flag: "wx" });
  return storageKey;
}

export async function getObject(storageKey: string): Promise<Buffer> {
  const raw = await readFile(fileFor(storageKey));
  if (!raw.subarray(0, 4).equals(MAGIC)) throw new Error("Unknown file format");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
  decipher.setAAD(Buffer.from(storageKey));
  decipher.setAuthTag(raw.subarray(16, 32));
  return Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
}

export async function deleteObject(storageKey: string) {
  await rm(fileFor(storageKey), { force: true });
}

/** Path for tests/diagnostics only. */
export const objectPath = fileFor;
