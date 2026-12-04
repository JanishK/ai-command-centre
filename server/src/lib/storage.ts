import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env.js";
import { prisma } from "./prisma.js";

// Private document storage on local disk. Each file is encrypted with
// AES-256-GCM under a key derived from ENCRYPTION_KEY (separate from the key
// used for tokens), stored under a random name outside any web root, and only
// ever read back through an authenticated, tenant-checked endpoint.
// STORAGE_DRIVER=database keeps the same encrypted bytes in Postgres instead,
// for hosts without a persistent disk (such as free tiers). Encryption happens
// here either way, so the database never sees plaintext.
// Swap this module for S3/GCS with server-side KMS encryption at scale.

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
  const blob = Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ct]);
  if (env.STORAGE_DRIVER === "database") {
    await prisma.storedObject.create({ data: { key: storageKey, data: blob } });
    return storageKey;
  }
  const file = fileFor(storageKey);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, blob, { mode: 0o600, flag: "wx" });
  return storageKey;
}

export async function getObject(storageKey: string): Promise<Buffer> {
  const raw = await readRaw(storageKey);
  if (!raw.subarray(0, 4).equals(MAGIC)) throw new Error("Unknown file format");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
  decipher.setAAD(Buffer.from(storageKey));
  decipher.setAuthTag(raw.subarray(16, 32));
  return Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
}

async function readRaw(storageKey: string): Promise<Buffer> {
  if (env.STORAGE_DRIVER === "database") {
    if (!/^[a-f0-9]{48}$/.test(storageKey)) throw new Error("Invalid storage key");
    const row = await prisma.storedObject.findUnique({ where: { key: storageKey } });
    if (!row) throw Object.assign(new Error("Object not found"), { code: "ENOENT" });
    return Buffer.from(row.data);
  }
  return readFile(fileFor(storageKey));
}

export async function deleteObject(storageKey: string) {
  if (env.STORAGE_DRIVER === "database") {
    await prisma.storedObject.deleteMany({ where: { key: storageKey } });
    return;
  }
  await rm(fileFor(storageKey), { force: true });
}

/** The encrypted bytes as stored, whichever driver is in use (tests/diagnostics). */
export const rawObject = readRaw;

/** Path for tests/diagnostics only. */
export const objectPath = fileFor;
