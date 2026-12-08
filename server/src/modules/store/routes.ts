import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { parse, parsePatch } from "../../lib/validate.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import { requireBusinessRole } from "../../middleware/businessAccess.js";
import { DECEMBER_2026_PICKS } from "./picks.js";
import { margin, shopifyCsv } from "./service.js";

export const storeRouter = Router();

const MAX_PRODUCTS = 200;
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
const minor = z.coerce.number().int().min(0).max(10_000_000);

const productInput = z.object({
  title: z.string().trim().min(1, "Title is required").max(140),
  category: optionalText(80),
  description: optionalText(2000),
  supplier: optionalText(80),
  supplierRef: optionalText(200),
  supplierUrl: z.string().trim().url().max(500).refine((u) => /^https:\/\//i.test(u), "Use an https link").optional().nullable().or(z.literal("")).transform((v) => v || null),
  shipsFrom: z.string().trim().length(2).toUpperCase().default("CN"),
  costMinor: minor,
  shippingMinor: minor.default(0),
  priceMinor: minor.refine((v) => v > 0, "Price must be more than zero"),
  compareAtMinor: minor.optional().nullable(),
  evidence: optionalText(2000),
  status: z.enum(["IDEA", "TESTING", "LIVE", "DROPPED"]).default("IDEA"),
});

const select = {
  id: true, title: true, category: true, description: true, supplier: true, supplierRef: true, supplierUrl: true, shipsFrom: true,
  costMinor: true, shippingMinor: true, priceMinor: true, compareAtMinor: true, evidence: true, status: true, sortOrder: true,
  createdAt: true, updatedAt: true,
} as const;

type Row = { costMinor: number; shippingMinor: number; priceMinor: number; shipsFrom: string };
const withMargin = <T extends Row>(p: T) => ({ ...p, ...margin(p) });

async function productOr404(businessId: string, id: string) {
  const p = await prisma.storeProduct.findFirst({ where: { id, businessId }, select });
  if (!p) throw notFound("Product not found");
  return p;
}

// GET /api/businesses/:businessId/store/products
storeRouter.get("/businesses/:businessId/store/products", requireBusinessRole("VIEWER"), async (req, res) => {
  const products = await prisma.storeProduct.findMany({ where: { businessId: req.membership!.businessId }, select, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  const rows = products.map(withMargin);
  const active = rows.filter((p) => p.status !== "DROPPED");
  res.json({
    products: rows,
    summary: {
      count: rows.length,
      live: rows.filter((p) => p.status === "LIVE").length,
      averageProfitMinor: active.length ? Math.round(active.reduce((s, p) => s + p.profitMinor, 0) / active.length) : 0,
      averageMarginPercent: active.length ? Math.round((active.reduce((s, p) => s + p.marginPercent, 0) / active.length) * 10) / 10 : 0,
    },
  });
});

storeRouter.post("/businesses/:businessId/store/products", requireBusinessRole("ADMIN"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const data = parse(productInput, req.body);
  const count = await prisma.storeProduct.count({ where: { businessId } });
  if (count >= MAX_PRODUCTS) throw badRequest(`A store can hold up to ${MAX_PRODUCTS} products here`);
  const product = await prisma.storeProduct.create({ data: { ...data, businessId, sortOrder: count }, select });
  await audit(req, "store.product_create", { businessId, targetType: "store_product", targetId: product.id });
  res.status(201).json({ product: withMargin(product) });
});

storeRouter.patch("/businesses/:businessId/store/products/:productId", requireBusinessRole("ADMIN"), async (req, res) => {
  const businessId = req.membership!.businessId;
  await productOr404(businessId, String(req.params.productId));
  const data = parsePatch(productInput, req.body);
  const product = await prisma.storeProduct.update({ where: { id: String(req.params.productId) }, data, select });
  await audit(req, "store.product_update", { businessId, targetType: "store_product", targetId: product.id, metadata: { fields: Object.keys(data) } });
  res.json({ product: withMargin(product) });
});

storeRouter.delete("/businesses/:businessId/store/products/:productId", requireBusinessRole("ADMIN"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const p = await productOr404(businessId, String(req.params.productId));
  await prisma.storeProduct.delete({ where: { id: p.id } });
  await audit(req, "store.product_delete", { businessId, targetType: "store_product", targetId: p.id, metadata: { title: p.title } });
  res.json({ ok: true });
});

// POST /api/businesses/:businessId/store/load-picks — adds the researched December 2026
// picks. Skips any already present (matched by title) so it is safe to press twice.
storeRouter.post("/businesses/:businessId/store/load-picks", requireBusinessRole("ADMIN"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const existing = await prisma.storeProduct.findMany({ where: { businessId }, select: { title: true } });
  const have = new Set(existing.map((p) => p.title.toLowerCase()));
  const fresh = DECEMBER_2026_PICKS.filter((p) => !have.has(p.title.toLowerCase()));
  if (existing.length + fresh.length > MAX_PRODUCTS) throw badRequest(`A store can hold up to ${MAX_PRODUCTS} products here`);
  await prisma.storeProduct.createMany({ data: fresh.map((p, i) => ({ ...p, businessId, sortOrder: existing.length + i })) });
  await audit(req, "store.load_picks", { businessId, targetType: "store", metadata: { added: fresh.length } });
  res.status(fresh.length ? 201 : 200).json({ added: fresh.length });
});

// GET /api/businesses/:businessId/store/shopify.csv — Shopify product import file.
// Every product is a draft; dropped products are left out.
storeRouter.get("/businesses/:businessId/store/shopify.csv", requireBusinessRole("MEMBER"), async (req, res) => {
  const businessId = req.membership!.businessId;
  const products = await prisma.storeProduct.findMany({ where: { businessId, status: { not: "DROPPED" } }, select, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  const csv = shopifyCsv(products, req.membership!.business.name);
  await audit(req, "store.export_shopify", { businessId, targetType: "store", metadata: { products: products.length } });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="shopify-products.csv"');
  res.send(csv);
});
