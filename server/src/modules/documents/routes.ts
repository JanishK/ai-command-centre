import { env } from "../../config/env.js";
import express, { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { parse } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { requireRoleFor } from "../email/access.js";
import { deleteObject, getObject, putObject } from "../../lib/storage.js";
import { BUSINESS_QUOTA_BYTES, MAX_BYTES, detectType, sha256 } from "./service.js";
import { analyseDocument } from "./ai.js";

export const documentsRouter = Router();

const KINDS = ["INVOICE", "CONTRACT", "RECEIPT", "AGREEMENT", "REPORT", "POLICY", "CORRESPONDENCE", "OTHER"] as const;
const select = {
  id: true, kind: true, title: true, originalName: true, mimeType: true, sizeBytes: true, notes: true, createdAt: true, deletedAt: true,
  aiSummarisedAt: true, businessId: true, business: { select: { name: true, brandColor: true, isDemo: true } },
} as const;

async function docFor(userId: string, id: string, min: "VIEWER" | "MEMBER" | "ADMIN" = "VIEWER") {
  const d = await prisma.document.findUnique({ where: { id } });
  if (!d) throw notFound("Document not found");
  await requireRoleFor(userId, d.businessId, min);
  return d;
}

documentsRouter.get("/documents", async (req, res) => {
  const q = parse(z.object({ businessId: z.string().optional(), kind: z.enum(KINDS).optional(), q: z.string().trim().max(200).optional(), trash: z.enum(["1"]).optional() }), req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  const where: Prisma.DocumentWhereInput = { businessId: { in: ids }, deletedAt: q.trash ? { not: null } : null };
  if (q.kind) where.kind = q.kind;
  if (q.q) where.OR = [{ title: { contains: q.q, mode: "insensitive" } }, { originalName: { contains: q.q, mode: "insensitive" } }, { notes: { contains: q.q, mode: "insensitive" } }, { extractedText: { contains: q.q, mode: "insensitive" } }];
  const documents = await prisma.document.findMany({ where, orderBy: { createdAt: "desc" }, take: 300, select });
  res.json({ documents });
});

// Upload: the raw file is the request body; metadata travels in the query string.
documentsRouter.post("/businesses/:businessId/documents", requireBusinessRole("MEMBER"),
  express.raw({ type: () => true, limit: MAX_BYTES }),
  async (req, res) => {
    const meta = parse(z.object({ fileName: z.string().trim().min(1).max(200), title: z.string().trim().max(200).optional(), kind: z.enum(KINDS).default("OTHER") }), req.query);
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, "The file is empty.", "empty_file");
    const type = detectType(buf, meta.fileName);
    if (!type) throw new HttpError(415, "That file type isn't accepted. Upload a PDF, image (PNG, JPEG, WebP, GIF), Word, Excel or PowerPoint file, or a text/CSV file.", "unsupported_type");
    const businessId = req.membership!.businessId;
    const used = await prisma.document.aggregate({ where: { businessId }, _sum: { sizeBytes: true } });
    if ((used._sum.sizeBytes ?? 0) + buf.length > BUSINESS_QUOTA_BYTES) throw new HttpError(413, `This business has used its ${env.DOCUMENT_QUOTA_MB >= 1024 ? `${Math.round(env.DOCUMENT_QUOTA_MB / 1024)} GB` : `${env.DOCUMENT_QUOTA_MB} MB`} of document storage. Permanently delete some files first.`, "quota_exceeded");
    const hash = sha256(buf);
    const dup = await prisma.document.findFirst({ where: { businessId, sha256: hash, deletedAt: null }, select: { id: true, title: true } });
    const storageKey = await putObject(buf);
    const title = meta.title || meta.fileName.replace(/\.[^.]+$/, "");
    const doc = await prisma.document.create({
      data: { businessId, kind: meta.kind, title, originalName: meta.fileName.replace(/[\r\n"\\/]/g, "_"), storageKey, mimeType: type.mime, sizeBytes: buf.length, sha256: hash, extractedText: type.text?.slice(0, 200_000) ?? null, uploadedById: req.auth!.user.id },
      select,
    });
    await audit(req, "document.upload", { businessId, targetType: "document", targetId: doc.id, metadata: { mime: type.mime, sizeBytes: buf.length } });
    res.status(201).json({ document: doc, duplicateOf: dup });
  });

documentsRouter.get("/documents/:id", async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id));
  const document = await prisma.document.findUniqueOrThrow({ where: { id: d.id }, select: { ...select, aiSummary: true, sha256: true } });
  res.json({ document });
});

// Only images and PDFs may open in the browser, and then inside a sandbox with no scripts.
const INLINE = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);
documentsRouter.get("/documents/:id/download", async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id));
  if (d.deletedAt) throw notFound("Document not found");
  const data = await getObject(d.storageKey);
  const inline = req.query.inline === "1" && INLINE.has(d.mimeType);
  const name = (d.originalName || `${d.title}`).replace(/[^\w.\- ()]/g, "_").slice(0, 150) || "document";
  res.setHeader("Content-Type", d.mimeType);
  res.setHeader("Content-Length", String(data.length));
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(d.originalName || name)}`);
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  await audit(req, "document.download", { businessId: d.businessId, targetType: "document", targetId: d.id });
  res.end(data);
});

documentsRouter.patch("/documents/:id", async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  const data = parse(z.object({ title: z.string().trim().min(1).max(200).optional(), kind: z.enum(KINDS).optional(), notes: z.string().trim().max(2000).optional().nullable() }), req.body);
  res.json({ document: await prisma.document.update({ where: { id: d.id }, data, select }) });
});

// Move to trash (recoverable), restore, or delete permanently (removes the stored file).
documentsRouter.delete("/documents/:id", async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  await prisma.document.update({ where: { id: d.id }, data: { deletedAt: new Date() } });
  await audit(req, "document.trash", { businessId: d.businessId, targetType: "document", targetId: d.id });
  res.json({ ok: true });
});

documentsRouter.post("/documents/:id/restore", async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  res.json({ document: await prisma.document.update({ where: { id: d.id }, data: { deletedAt: null }, select }) });
});

documentsRouter.delete("/documents/:id/permanent", async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id), "ADMIN");
  if (!d.deletedAt) throw new HttpError(400, "Move the document to the trash first.", "not_in_trash");
  await prisma.document.delete({ where: { id: d.id } });
  await deleteObject(d.storageKey);
  await audit(req, "document.delete", { businessId: d.businessId, targetType: "document", targetId: d.id, metadata: { title: d.title.slice(0, 100), sha256: d.sha256 } });
  res.json({ ok: true });
});

documentsRouter.post("/documents/:id/analyse", aiLimiter, async (req, res) => {
  const d = await docFor(req.auth!.user.id, String(req.params.id), "MEMBER");
  if (d.deletedAt) throw notFound("Document not found");
  const doc = await analyseDocument(d.id, req.auth!.user.id);
  res.json({ analysis: doc.aiSummary, analysedAt: doc.aiSummarisedAt });
});
