// Margin maths and the Shopify import file for store products. Nothing here talks to
// a supplier or a payment provider.

// Card processing estimate (Shopify Payments UK online rates are around 1.5-2% + 25p
// depending on plan). Kept deliberately on the high side.
export const CARD_FEE_PERCENT = 2;
export const CARD_FEE_FIXED_MINOR = 25;
// UK standard VAT is 20%, so the VAT inside a VAT-inclusive price is 1/6 of it.
const VAT_FRACTION = 1 / 6;

export interface Costed {
  costMinor: number;
  shippingMinor: number;
  priceMinor: number;
  shipsFrom: string;
}

/**
 * Profit per sale before advertising, in minor units.
 * Goods of £135 or less sent from outside the UK straight to a UK customer carry UK
 * VAT charged by the seller at the point of sale (HMRC), so the seller must register
 * for VAT and the VAT comes out of the price. Stock already in the UK (a UK
 * warehouse) follows the normal rules, so a seller under the VAT threshold keeps it.
 */
export function margin(p: Costed) {
  const fee = Math.round((p.priceMinor * CARD_FEE_PERCENT) / 100) + CARD_FEE_FIXED_MINOR;
  const vat = p.shipsFrom.toUpperCase() !== "GB" && p.priceMinor <= 13_500 ? Math.round(p.priceMinor * VAT_FRACTION) : 0;
  const profit = p.priceMinor - p.costMinor - p.shippingMinor - fee - vat;
  return {
    feeMinor: fee,
    vatMinor: vat,
    profitMinor: profit,
    marginPercent: p.priceMinor > 0 ? Math.round((profit / p.priceMinor) * 1000) / 10 : 0,
    // Most a single sale can spend on ads before it loses money.
    breakEvenAdMinor: Math.max(0, profit),
  };
}

export function handleFor(title: string) {
  return title.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "product";
}

function csvCell(v: string | number | null | undefined) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Stop spreadsheet apps treating a cell as a formula.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pounds = (minor: number | null | undefined) => (minor == null ? "" : (minor / 100).toFixed(2));

export interface ExportProduct extends Costed {
  title: string;
  category: string | null;
  description: string | null;
  supplier: string | null;
  compareAtMinor: number | null;
}

// Shopify's product CSV (classic column names, still accepted by the importer).
// Every product goes in as a DRAFT and unpublished: the owner reviews and publishes.
export const SHOPIFY_COLUMNS = [
  "Handle", "Title", "Body (HTML)", "Vendor", "Type", "Tags", "Published", "Option1 Name", "Option1 Value", "Variant SKU",
  "Variant Inventory Policy", "Variant Fulfillment Service", "Variant Price", "Variant Compare At Price", "Variant Requires Shipping",
  "Variant Taxable", "Gift Card", "SEO Title", "SEO Description", "Cost per item", "Status",
] as const;

export function shopifyCsv(products: ExportProduct[], vendor: string) {
  const used = new Set<string>();
  const rows = products.map((p) => {
    let handle = handleFor(p.title);
    for (let i = 2; used.has(handle); i++) handle = `${handleFor(p.title)}-${i}`;
    used.add(handle);
    const desc = p.description ?? "";
    const row: Record<(typeof SHOPIFY_COLUMNS)[number], string | number | null> = {
      Handle: handle,
      Title: p.title,
      "Body (HTML)": desc ? `<p>${escapeHtml(desc)}</p>` : "",
      Vendor: vendor,
      Type: p.category,
      Tags: ["christmas-2026", p.category ? handleFor(p.category) : null].filter(Boolean).join(", "),
      Published: "FALSE",
      "Option1 Name": "Title",
      "Option1 Value": "Default Title",
      "Variant SKU": `CC-${handle.slice(0, 24).replace(/-+$/, "").toUpperCase()}`,
      "Variant Inventory Policy": "continue", // dropshipped: no stock held
      "Variant Fulfillment Service": "manual",
      "Variant Price": pounds(p.priceMinor),
      "Variant Compare At Price": pounds(p.compareAtMinor),
      "Variant Requires Shipping": "TRUE",
      "Variant Taxable": "TRUE",
      "Gift Card": "FALSE",
      "SEO Title": p.title.slice(0, 70),
      "SEO Description": desc.slice(0, 320),
      "Cost per item": pounds(p.costMinor + p.shippingMinor),
      Status: "draft",
    };
    return SHOPIFY_COLUMNS.map((c) => csvCell(row[c])).join(",");
  });
  return [SHOPIFY_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
