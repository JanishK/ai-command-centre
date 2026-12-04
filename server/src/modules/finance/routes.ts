import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { parse, parsePatch } from "../../lib/validate.js";
import { audit } from "../../lib/audit.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { aiLimiter } from "../../middleware/rateLimit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { scopedBusinessIds } from "../dashboard/service.js";
import { MAX_ROWS, Mapping, applyMapping, csvCell, guessMapping, parseCsv } from "./csv.js";
import { buildReport, checkUnusual, refreshOverdue } from "./service.js";
import { suggestCategories } from "./ai.js";

// Finances are records only. Nothing in this module can pay, transfer or move
// money; "mark as paid" records what already happened elsewhere.
export const financeRouter = Router();

const DAY = 86_400_000;
const money = z.coerce.number().positive("Amount must be more than zero").max(100_000_000).transform((v) => Math.round(v * 100));
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

const txSelect = {
  id: true, type: true, amountMinor: true, currency: true, description: true, counterparty: true, occurredAt: true, source: true, notes: true,
  flagged: true, flagReason: true, categoryId: true, importBatchId: true, businessId: true, createdAt: true,
  category: { select: { id: true, name: true } }, business: { select: { name: true, brandColor: true, isDemo: true } },
} as const;

// ── Transactions ────────────────────────────────────────
const TxQuery = z.object({
  businessId: z.string().optional(),
  type: z.enum(["INCOME", "EXPENSE"]).optional(),
  categoryId: z.string().optional(), // a category id, or "none"
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  q: z.string().trim().max(200).optional(),
  flagged: z.enum(["1", "0"]).optional(),
  source: z.enum(["MANUAL", "CSV_IMPORT", "BANK_FEED", "DEMO"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

function txWhere(ids: string[], q: z.infer<typeof TxQuery>): Prisma.TransactionWhereInput {
  const where: Prisma.TransactionWhereInput = { businessId: { in: ids } };
  if (q.type) where.type = q.type;
  if (q.categoryId) where.categoryId = q.categoryId === "none" ? null : q.categoryId;
  if (q.from || q.to) where.occurredAt = { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: new Date(q.to.getTime() + DAY) } : {}) };
  if (q.flagged === "1") where.flagged = true;
  if (q.source) where.source = q.source;
  if (q.q) where.OR = [{ description: { contains: q.q, mode: "insensitive" } }, { counterparty: { contains: q.q, mode: "insensitive" } }, { notes: { contains: q.q, mode: "insensitive" } }];
  return where;
}

financeRouter.get("/finance/transactions", async (req, res) => {
  const q = parse(TxQuery, req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  const where = txWhere(ids, q);
  const pageSize = 50;
  const [transactions, total, sums] = await Promise.all([
    prisma.transaction.findMany({ where, orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }], skip: (q.page - 1) * pageSize, take: pageSize, select: txSelect }),
    prisma.transaction.count({ where }),
    prisma.transaction.groupBy({ by: ["type", "currency"], where, _sum: { amountMinor: true } }),
  ]);
  res.json({ transactions, total, page: q.page, pageSize, sums: sums.map((s) => ({ type: s.type, currency: s.currency, total: s._sum.amountMinor ?? 0 })) });
});

// CSV export of the filtered list. Text cells are escaped against formula injection.
financeRouter.get("/finance/transactions/export", async (req, res) => {
  const q = parse(TxQuery, req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  const rows = await prisma.transaction.findMany({ where: txWhere(ids, q), orderBy: { occurredAt: "asc" }, take: 20_000, select: txSelect });
  const lines = [["Date", "Business", "Type", "Description", "Payee", "Category", "Amount", "Currency", "Source", "Flagged", "Notes"].join(",")];
  for (const t of rows) {
    lines.push([t.occurredAt.toISOString().slice(0, 10), t.business.name, t.type, t.description, t.counterparty, t.category?.name ?? "", ((t.type === "EXPENSE" ? -1 : 1) * t.amountMinor / 100).toFixed(2), t.currency, t.source, t.flagged ? "yes" : "", t.notes].map(csvCell).join(","));
  }
  await audit(req, "finance.export", { metadata: { rows: rows.length, businessId: q.businessId ?? "all" } });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="transactions-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send("﻿" + lines.join("\r\n"));
});

const TxInput = z.object({
  type: z.enum(["INCOME", "EXPENSE"]),
  amount: money,
  description: z.string().trim().min(1, "Description is required").max(300),
  counterparty: optText(200),
  occurredAt: z.coerce.date(),
  categoryId: z.string().optional().nullable(),
  notes: optText(2000),
});

async function checkCategory(businessId: string, categoryId: string | null | undefined) {
  if (!categoryId) return;
  const c = await prisma.expenseCategory.findFirst({ where: { id: categoryId, businessId } });
  if (!c) throw new HttpError(400, "That category doesn't belong to this business.", "bad_category");
}

financeRouter.post("/businesses/:businessId/transactions", requireBusinessRole("MEMBER"), async (req, res) => {
  const { amount, ...d } = parse(TxInput, req.body);
  const businessId = req.membership!.businessId;
  await checkCategory(businessId, d.categoryId);
  const t = await prisma.transaction.create({ data: { ...d, amountMinor: amount, businessId, currency: req.membership!.business.currency, source: "MANUAL", createdById: req.auth!.user.id }, select: { id: true } });
  await checkUnusual(businessId, [t.id]);
  await audit(req, "transaction.create", { businessId, targetType: "transaction", targetId: t.id });
  res.status(201).json({ transaction: await prisma.transaction.findUniqueOrThrow({ where: { id: t.id }, select: txSelect }) });
});

financeRouter.patch("/businesses/:businessId/transactions/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const existing = await prisma.transaction.findFirst({ where: { id: String(req.params.id), businessId } });
  if (!existing) throw notFound("Transaction not found");
  const d = parse(TxInput.partial().extend({ flagged: z.literal(false).optional() }), req.body);
  // Imported and demo rows mirror a statement: their date, amount and direction stay as imported.
  if (existing.source !== "MANUAL" && (d.amount !== undefined || d.type !== undefined || d.occurredAt !== undefined)) {
    throw new HttpError(400, "Imported transactions keep the date, amount and direction from the statement. Delete and re-add it if it's wrong.", "imported_locked");
  }
  await checkCategory(businessId, d.categoryId);
  const { amount, flagged, ...rest } = d;
  const t = await prisma.transaction.update({
    where: { id: existing.id },
    data: { ...rest, ...(amount !== undefined ? { amountMinor: amount } : {}), ...(flagged === false ? { flagged: false, flagReason: null } : {}) },
    select: txSelect,
  });
  res.json({ transaction: t });
});

financeRouter.delete("/businesses/:businessId/transactions/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const t = await prisma.transaction.findFirst({ where: { id: String(req.params.id), businessId } });
  if (!t) throw notFound("Transaction not found");
  await prisma.transaction.delete({ where: { id: t.id } });
  await audit(req, "transaction.delete", { businessId, targetType: "transaction", targetId: t.id, metadata: { amountMinor: t.amountMinor, type: t.type, description: t.description.slice(0, 100), occurredAt: t.occurredAt.toISOString() } });
  res.json({ ok: true });
});

financeRouter.post("/businesses/:businessId/transactions/categorise", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const { assignments } = parse(z.object({ assignments: z.array(z.object({ id: z.string(), categoryId: z.string().nullable() })).min(1).max(500) }), req.body);
  const catIds = [...new Set(assignments.map((a) => a.categoryId).filter((x): x is string => !!x))];
  const valid = await prisma.expenseCategory.count({ where: { id: { in: catIds }, businessId } });
  if (valid !== catIds.length) throw new HttpError(400, "A category doesn't belong to this business.", "bad_category");
  let updated = 0;
  await prisma.$transaction(async (tx) => {
    for (const a of assignments) {
      updated += (await tx.transaction.updateMany({ where: { id: a.id, businessId }, data: { categoryId: a.categoryId } })).count;
    }
  });
  res.json({ updated });
});

financeRouter.post("/businesses/:businessId/transactions/suggest-categories", aiLimiter, requireBusinessRole("MEMBER"), async (req, res) => {
  res.json({ suggestions: await suggestCategories(req.membership!.businessId, req.auth!.user.id) });
});

// ── Categories ──────────────────────────────────────────
financeRouter.get("/businesses/:businessId/categories", requireBusinessRole("VIEWER"), async (req, res) => {
  const categories = await prisma.expenseCategory.findMany({ where: { businessId: req.membership!.businessId }, orderBy: { name: "asc" }, select: { id: true, name: true, taxDeductible: true, _count: { select: { transactions: true } } } });
  res.json({ categories });
});

const CatInput = z.object({ name: z.string().trim().min(1, "Name is required").max(60), taxDeductible: z.boolean().default(true) });

financeRouter.post("/businesses/:businessId/categories", requireBusinessRole("MEMBER"), async (req, res) => {
  const d = parse(CatInput, req.body);
  const businessId = req.membership!.businessId;
  if (await prisma.expenseCategory.findFirst({ where: { businessId, name: { equals: d.name, mode: "insensitive" } } })) throw new HttpError(409, "A category with that name already exists.", "duplicate");
  if ((await prisma.expenseCategory.count({ where: { businessId } })) >= 100) throw new HttpError(400, "A business can have up to 100 categories.", "too_many");
  res.status(201).json({ category: await prisma.expenseCategory.create({ data: { ...d, businessId } }) });
});

financeRouter.patch("/businesses/:businessId/categories/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const d = parsePatch(CatInput, req.body);
  const businessId = req.membership!.businessId;
  const c = await prisma.expenseCategory.findFirst({ where: { id: String(req.params.id), businessId } });
  if (!c) throw notFound("Category not found");
  if (d.name && (await prisma.expenseCategory.findFirst({ where: { businessId, id: { not: c.id }, name: { equals: d.name, mode: "insensitive" } } }))) throw new HttpError(409, "A category with that name already exists.", "duplicate");
  res.json({ category: await prisma.expenseCategory.update({ where: { id: c.id }, data: d }) });
});

financeRouter.delete("/businesses/:businessId/categories/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const { count } = await prisma.expenseCategory.deleteMany({ where: { id: String(req.params.id), businessId } }); // transactions become uncategorised
  if (!count) throw notFound("Category not found");
  res.json({ ok: true });
});

// ── CSV statement import ────────────────────────────────
const ImportInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  csv: z.string().min(1, "The file is empty").max(2_000_000, "The file is larger than 2 MB. Split it into smaller date ranges."),
  mapping: Mapping.optional(),
  categoryId: z.string().optional().nullable(),
});

async function prepare(businessId: string, input: z.infer<typeof ImportInput>) {
  const all = parseCsv(input.csv);
  if (all.length < 2) throw new HttpError(400, "The file needs a header row and at least one transaction.", "empty_csv");
  const [header, ...rows] = all as [string[], ...string[][]];
  if (rows.length > MAX_ROWS) throw new HttpError(400, `The file has ${rows.length} rows; the limit is ${MAX_ROWS}. Split it into smaller date ranges.`, "too_many_rows");
  const guessed = guessMapping(header, rows.slice(0, 20));
  const mappingResult = Mapping.safeParse(input.mapping ?? guessed);
  if (!mappingResult.success) return { header, mapping: guessed, needsMapping: true as const, rows: [], parsed: [], duplicates: new Set<string>(), rowCount: rows.length };
  const mapping = mappingResult.data;
  const maxCol = Math.max(...[mapping.date, mapping.description, mapping.amount, mapping.moneyIn, mapping.moneyOut, mapping.counterparty].filter((x): x is number => x !== undefined));
  if (maxCol >= header.length) throw new HttpError(400, "The column mapping points at a column the file doesn't have.", "bad_mapping");
  const parsed = applyMapping(rows, mapping);
  const hashes = parsed.flatMap((p) => (p.hash ? [p.hash] : []));
  const existing = await prisma.transaction.findMany({ where: { businessId, importHash: { in: hashes } }, select: { importHash: true } });
  return { header, mapping, needsMapping: false as const, rows, parsed, duplicates: new Set(existing.map((e) => e.importHash!)), rowCount: rows.length };
}

financeRouter.post("/businesses/:businessId/imports/preview", requireBusinessRole("MEMBER"), async (req, res) => {
  const input = parse(ImportInput, req.body);
  const p = await prepare(req.membership!.businessId, input);
  const valid = p.parsed.filter((r) => !r.error);
  res.json({
    header: p.header, mapping: p.mapping, needsMapping: p.needsMapping, sampleRows: p.rows.slice(0, 5),
    stats: { rows: p.rowCount, valid: valid.length, errors: p.parsed.length - valid.length, duplicates: valid.filter((r) => p.duplicates.has(r.hash!)).length, newRows: valid.filter((r) => !p.duplicates.has(r.hash!)).length, moneyIn: valid.filter((r) => r.amountMinor! > 0).reduce((s, r) => s + r.amountMinor!, 0), moneyOut: valid.filter((r) => r.amountMinor! < 0).reduce((s, r) => s - r.amountMinor!, 0) },
    preview: p.parsed.slice(0, 50).map((r) => ({ line: r.line, occurredAt: r.occurredAt, description: r.description, counterparty: r.counterparty, amountMinor: r.amountMinor, error: r.error ?? null, duplicate: !!r.hash && p.duplicates.has(r.hash) })),
    errors: p.parsed.filter((r) => r.error).slice(0, 20).map((r) => ({ line: r.line, error: r.error })),
  });
});

financeRouter.post("/businesses/:businessId/imports", requireBusinessRole("MEMBER"), async (req, res) => {
  const input = parse(ImportInput, req.body);
  if (!input.mapping) throw new HttpError(400, "Confirm the column mapping before importing.", "mapping_required");
  const businessId = req.membership!.businessId;
  await checkCategory(businessId, input.categoryId);
  const p = await prepare(businessId, input);
  const fresh = p.parsed.filter((r) => !r.error && !p.duplicates.has(r.hash!));
  const currency = req.membership!.business.currency;
  const result = await prisma.$transaction(async (tx) => {
    const batch = await tx.importBatch.create({ data: { businessId, fileName: input.fileName, rowCount: p.rowCount, importedCount: 0, duplicateCount: 0, createdById: req.auth!.user.id } });
    const created = await tx.transaction.createManyAndReturn({
      data: fresh.map((r) => ({
        businessId, importBatchId: batch.id, importHash: r.hash!, source: "CSV_IMPORT" as const, currency, createdById: req.auth!.user.id,
        type: r.amountMinor! < 0 ? ("EXPENSE" as const) : ("INCOME" as const), amountMinor: Math.abs(r.amountMinor!),
        description: r.description, counterparty: r.counterparty, occurredAt: r.occurredAt!,
        categoryId: r.amountMinor! < 0 ? input.categoryId ?? null : null,
      })),
      skipDuplicates: true, // a concurrent import of the same file can't double-insert
      select: { id: true },
    });
    const valid = p.parsed.filter((r) => !r.error).length;
    const b = await tx.importBatch.update({ where: { id: batch.id }, data: { importedCount: created.length, duplicateCount: valid - created.length } });
    return { batch: b, ids: created.map((c) => c.id) };
  });
  const flagged = await checkUnusual(businessId, result.ids);
  await audit(req, "finance.import", { businessId, targetType: "import_batch", targetId: result.batch.id, metadata: { fileName: input.fileName, rows: p.rowCount, imported: result.batch.importedCount, duplicates: result.batch.duplicateCount } });
  res.status(201).json({ batch: result.batch, errors: p.parsed.filter((r) => r.error).length, flagged });
});

financeRouter.get("/businesses/:businessId/imports", requireBusinessRole("VIEWER"), async (req, res) => {
  const imports = await prisma.importBatch.findMany({ where: { businessId: req.membership!.businessId }, orderBy: { createdAt: "desc" }, take: 50 });
  res.json({ imports });
});

// Undo an import: deletes exactly the rows that import created.
financeRouter.delete("/businesses/:businessId/imports/:id", requireBusinessRole("ADMIN"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const b = await prisma.importBatch.findFirst({ where: { id: String(req.params.id), businessId, undoneAt: null } });
  if (!b) throw notFound("Import not found");
  const [{ count }] = await prisma.$transaction([
    prisma.transaction.deleteMany({ where: { businessId, importBatchId: b.id } }),
    prisma.importBatch.update({ where: { id: b.id }, data: { undoneAt: new Date() } }),
  ]);
  await audit(req, "finance.import_undo", { businessId, targetType: "import_batch", targetId: b.id, metadata: { deleted: count } });
  res.json({ ok: true, deleted: count });
});

// ── Invoices ────────────────────────────────────────────
const invSelect = {
  id: true, direction: true, number: true, counterparty: true, amountMinor: true, currency: true, issuedAt: true, dueAt: true, paidAt: true, status: true, notes: true, businessId: true, createdAt: true,
  business: { select: { name: true, brandColor: true, isDemo: true } },
} as const;

financeRouter.get("/finance/invoices", async (req, res) => {
  const q = parse(z.object({ businessId: z.string().optional(), direction: z.enum(["RECEIVABLE", "PAYABLE"]).optional(), status: z.enum(["open", "overdue", "paid", "draft", "void", "all"]).default("open"), q: z.string().trim().max(200).optional() }), req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  await refreshOverdue(ids);
  const where: Prisma.InvoiceWhereInput = { businessId: { in: ids } };
  if (q.direction) where.direction = q.direction;
  const statusMap = { open: { in: ["SENT", "OVERDUE"] as ("SENT" | "OVERDUE")[] }, overdue: "OVERDUE" as const, paid: "PAID" as const, draft: "DRAFT" as const, void: "VOID" as const };
  if (q.status !== "all") where.status = statusMap[q.status];
  if (q.q) where.OR = [{ number: { contains: q.q, mode: "insensitive" } }, { counterparty: { contains: q.q, mode: "insensitive" } }];
  const [invoices, totals] = await Promise.all([
    prisma.invoice.findMany({ where, orderBy: [{ dueAt: "asc" }], take: 300, select: invSelect }),
    prisma.invoice.groupBy({ by: ["direction", "status", "currency"], where: { businessId: { in: ids }, status: { in: ["SENT", "OVERDUE"] } }, _sum: { amountMinor: true }, _count: true }),
  ]);
  res.json({ invoices, totals: totals.map((t) => ({ direction: t.direction, status: t.status, currency: t.currency, total: t._sum.amountMinor ?? 0, count: t._count })) });
});

const InvInput = z.object({
  direction: z.enum(["RECEIVABLE", "PAYABLE"]),
  number: z.string().trim().min(1, "Invoice number is required").max(50),
  counterparty: z.string().trim().min(1, "Who is it with?").max(200),
  amount: money,
  issuedAt: z.coerce.date(),
  dueAt: z.coerce.date(),
  status: z.enum(["DRAFT", "SENT"]).default("SENT"),
  notes: optText(2000),
}).refine((v) => v.dueAt >= v.issuedAt, { message: "The due date can't be before the issue date", path: ["dueAt"] });

financeRouter.post("/businesses/:businessId/invoices", requireBusinessRole("MEMBER"), async (req, res) => {
  const { amount, ...d } = parse(InvInput, req.body);
  const businessId = req.membership!.businessId;
  if (await prisma.invoice.findFirst({ where: { businessId, direction: d.direction, number: d.number } })) throw new HttpError(409, "An invoice with that number already exists.", "duplicate");
  const inv = await prisma.invoice.create({ data: { ...d, amountMinor: amount, businessId, currency: req.membership!.business.currency }, select: { id: true } });
  await refreshOverdue([businessId]);
  await audit(req, "invoice.create", { businessId, targetType: "invoice", targetId: inv.id });
  res.status(201).json({ invoice: await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id }, select: invSelect }) });
});

financeRouter.patch("/businesses/:businessId/invoices/:id", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const inv = await prisma.invoice.findFirst({ where: { id: String(req.params.id), businessId } });
  if (!inv) throw notFound("Invoice not found");
  const d = parse(z.object({
    number: z.string().trim().min(1).max(50).optional(),
    counterparty: z.string().trim().min(1).max(200).optional(),
    amount: money.optional(),
    issuedAt: z.coerce.date().optional(),
    dueAt: z.coerce.date().optional(),
    notes: optText(2000),
    // Status changes record what happened elsewhere. Nothing is paid from here.
    status: z.enum(["DRAFT", "SENT", "PAID", "VOID"]).optional(),
    paidAt: z.coerce.date().optional(),
    recordTransaction: z.boolean().default(false),
  }), req.body);
  if (inv.status === "PAID" && (d.amount !== undefined || d.status === "DRAFT")) throw new HttpError(400, "A paid invoice can't be edited. Mark it unpaid first.", "invoice_paid");
  const { amount, recordTransaction, paidAt, status, ...rest } = d;
  const becomingPaid = status === "PAID" && inv.status !== "PAID";
  const data: Prisma.InvoiceUpdateInput = { ...rest, ...(amount !== undefined ? { amountMinor: amount } : {}) };
  if (status) {
    data.status = status;
    data.paidAt = status === "PAID" ? paidAt ?? inv.paidAt ?? new Date() : null;
  }
  const issued = d.issuedAt ?? inv.issuedAt, due = d.dueAt ?? inv.dueAt;
  if (due < issued) throw new HttpError(400, "The due date can't be before the issue date.", "bad_dates");
  await prisma.$transaction(async (tx) => {
    await tx.invoice.update({ where: { id: inv.id }, data });
    // Unpaid again: back to SENT (refreshOverdue sets OVERDUE if it's late).
    if (becomingPaid && recordTransaction) {
      await tx.transaction.create({ data: {
        businessId, type: inv.direction === "RECEIVABLE" ? "INCOME" : "EXPENSE", amountMinor: amount ?? inv.amountMinor, currency: inv.currency,
        description: `Invoice ${d.number ?? inv.number} ${inv.direction === "RECEIVABLE" ? "from" : "to"} ${d.counterparty ?? inv.counterparty}`, counterparty: d.counterparty ?? inv.counterparty,
        occurredAt: (data.paidAt as Date) ?? new Date(), source: "MANUAL", createdById: req.auth!.user.id, notes: "Recorded when the invoice was marked paid",
      } });
    }
  });
  await refreshOverdue([businessId]);
  if (status) await audit(req, "invoice.status", { businessId, targetType: "invoice", targetId: inv.id, metadata: { from: inv.status, to: status, recordTransaction } });
  res.json({ invoice: await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id }, select: invSelect }) });
});

financeRouter.delete("/businesses/:businessId/invoices/:id", requireBusinessRole("ADMIN"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const inv = await prisma.invoice.findFirst({ where: { id: String(req.params.id), businessId } });
  if (!inv) throw notFound("Invoice not found");
  await prisma.invoice.delete({ where: { id: inv.id } });
  await audit(req, "invoice.delete", { businessId, targetType: "invoice", targetId: inv.id, metadata: { number: inv.number, amountMinor: inv.amountMinor, status: inv.status } });
  res.json({ ok: true });
});

// ── Reports ─────────────────────────────────────────────
financeRouter.get("/finance/report", async (req, res) => {
  const q = parse(z.object({ businessId: z.string().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }), req.query);
  const ids = await scopedBusinessIds(req.auth!.user.id, q.businessId);
  const now = new Date();
  const from = q.from ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const to = q.to ? new Date(q.to.getTime() + DAY) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  if (to <= from) throw new HttpError(400, "The end date must be after the start date.", "bad_range");
  if (to.getTime() - from.getTime() > 3 * 366 * DAY) throw new HttpError(400, "Reports cover up to three years at a time.", "bad_range");
  await refreshOverdue(ids);
  const [report, flagged, receivable, payable] = await Promise.all([
    buildReport(ids, { from, to }),
    prisma.transaction.count({ where: { businessId: { in: ids }, flagged: true } }),
    prisma.invoice.groupBy({ by: ["currency", "status"], where: { businessId: { in: ids }, direction: "RECEIVABLE", status: { in: ["SENT", "OVERDUE"] } }, _sum: { amountMinor: true }, _count: true }),
    prisma.invoice.groupBy({ by: ["currency", "status"], where: { businessId: { in: ids }, direction: "PAYABLE", status: { in: ["SENT", "OVERDUE"] } }, _sum: { amountMinor: true }, _count: true }),
  ]);
  const inv = (rows: typeof receivable) => rows.map((r) => ({ currency: r.currency, status: r.status, total: r._sum.amountMinor ?? 0, count: r._count }));
  res.json({ ...report, flaggedCount: flagged, receivable: inv(receivable), payable: inv(payable), businessCount: ids.length });
});
