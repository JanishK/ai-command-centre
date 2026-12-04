import { env } from "../../config/env.js";
import { createHash } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { deleteObject } from "../../lib/storage.js";

export const MAX_BYTES = 10 * 1024 * 1024;
export const BUSINESS_QUOTA_BYTES = env.DOCUMENT_QUOTA_MB * 1024 * 1024;

export interface Detected { mime: string; ext: string; text?: string }

const OFFICE: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const TEXT: Record<string, string> = { txt: "text/plain", csv: "text/csv", md: "text/markdown" };

/**
 * Decides the file type from its content, not from what the browser claimed.
 * Only common business formats are accepted. HTML, SVG, scripts, executables
 * and macro-enabled Office files are refused, so nothing stored here can run
 * in the browser when downloaded.
 */
export function detectType(buf: Buffer, fileName: string): Detected | null {
  const ext = (fileName.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1] ?? "");
  const starts = (sig: number[] | string, offset = 0) => (typeof sig === "string" ? buf.subarray(offset, offset + sig.length).toString("latin1") === sig : sig.every((b, i) => buf[offset + i] === b));
  if (starts("%PDF-")) return { mime: "application/pdf", ext: "pdf" };
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png" };
  if (starts([0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg" };
  if (starts("GIF87a") || starts("GIF89a")) return { mime: "image/gif", ext: "gif" };
  if (starts("RIFF") && starts("WEBP", 8)) return { mime: "image/webp", ext: "webp" };
  if (starts([0x50, 0x4b, 0x03, 0x04])) {
    const head = buf.subarray(0, 64 * 1024).toString("latin1");
    if (OFFICE[ext] && head.includes("[Content_Types].xml") && !head.includes("vbaProject.bin")) return { mime: OFFICE[ext]!, ext };
    return null;
  }
  if (TEXT[ext]) {
    if (buf.subarray(0, 8192).includes(0)) return null;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      if (/<\s*(script|html|svg|iframe)\b/i.test(text.slice(0, 4096))) return null;
      return { mime: TEXT[ext]!, ext, text };
    } catch { return null; }
  }
  return null;
}

export const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

/** Removes stored files for the given documents (used before cascading deletes). */
export async function purgeFiles(where: { businessId?: string | { in: string[] }; id?: string }) {
  const docs = await prisma.document.findMany({ where, select: { storageKey: true } });
  await Promise.all(docs.map((d) => deleteObject(d.storageKey).catch(() => undefined)));
  return docs.length;
}
