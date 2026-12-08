import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { margin, shopifyCsv } from "../src/modules/store/service.js";
import { DECEMBER_2026_PICKS } from "../src/modules/store/picks.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();

async function store() {
  const owner = await registerAgent(app, "Owner");
  const biz = (await owner.agent.post("/api/businesses").set(H).send({ name: "Cosy Finds", industry: "E-commerce (dropshipping)" })).body.business;
  return { owner, biz, base: `/api/businesses/${biz.id}/store` };
}

describe("store margin maths", () => {
  it("takes card fees and, for goods shipped from abroad, the point-of-sale VAT", () => {
    const abroad = margin({ priceMinor: 2400, costMinor: 600, shippingMinor: 300, shipsFrom: "CN" });
    expect(abroad.feeMinor).toBe(48 + 25);
    expect(abroad.vatMinor).toBe(400);
    expect(abroad.profitMinor).toBe(2400 - 600 - 300 - 73 - 400);
    const uk = margin({ priceMinor: 2400, costMinor: 600, shippingMinor: 300, shipsFrom: "GB" });
    expect(uk.vatMinor).toBe(0);
    expect(uk.profitMinor).toBe(abroad.profitMinor + 400);
  });

  it("makes every researched pick profitable before ads, even with VAT", () => {
    expect(DECEMBER_2026_PICKS).toHaveLength(10);
    for (const p of DECEMBER_2026_PICKS) expect(margin(p).profitMinor).toBeGreaterThan(300);
  });

  it("writes a Shopify CSV of drafts, escaping quotes and neutralising formulas", () => {
    const csv = shopifyCsv([{ title: '=HYPERLINK("x")', category: "Toys, games", description: 'A "great" <gift>', supplier: null, costMinor: 100, shippingMinor: 50, priceMinor: 999, compareAtMinor: null, shipsFrom: "CN" }], "Shop");
    const [header = "", row = ""] = csv.trim().split("\r\n");
    expect(header.split(",")).toContain("Status");
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(row).toContain("&lt;gift&gt;");
    expect(row).toContain(",9.99,,");
    expect(row).toContain(",1.50,draft");
    expect(row).toContain(",FALSE,");
  });
});

describe("store products API", () => {
  it("loads the picks once, lists them with margins and exports a Shopify file", async () => {
    const { owner, base } = await store();
    const first = await owner.agent.post(`${base}/load-picks`).set(H);
    expect(first.status).toBe(201);
    expect(first.body.added).toBe(10);
    expect((await owner.agent.post(`${base}/load-picks`).set(H)).body.added).toBe(0);

    const list = await owner.agent.get(`${base}/products`);
    expect(list.body.products).toHaveLength(10);
    expect(list.body.products[0]).toHaveProperty("profitMinor");
    expect(list.body.summary.averageMarginPercent).toBeGreaterThan(20);

    const csv = await owner.agent.get(`${base}/shopify.csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text.trim().split("\r\n")).toHaveLength(11);
    expect(csv.text).not.toMatch(/,active\r\n/);
  });

  it("creates, updates and deletes a product, and validates input", async () => {
    const { owner, base } = await store();
    expect((await owner.agent.post(`${base}/products`).set(H).send({ title: "", costMinor: 1, priceMinor: 0 })).status).toBe(400);
    expect((await owner.agent.post(`${base}/products`).set(H).send({ title: "X", costMinor: 1, priceMinor: 100, supplierUrl: "javascript:alert(1)" })).status).toBe(400);
    const made = await owner.agent.post(`${base}/products`).set(H).send({ title: "Mug warmer", costMinor: 500, shippingMinor: 200, priceMinor: 1999, shipsFrom: "gb" });
    expect(made.status).toBe(201);
    expect(made.body.product.shipsFrom).toBe("GB");
    expect(made.body.product.vatMinor).toBe(0);
    const id = made.body.product.id;
    const upd = await owner.agent.patch(`${base}/products/${id}`).set(H).send({ status: "LIVE" });
    expect(upd.body.product.status).toBe("LIVE");
    expect(upd.body.product.priceMinor).toBe(1999);
    expect((await owner.agent.delete(`${base}/products/${id}`).set(H)).status).toBe(200);
    expect((await owner.agent.delete(`${base}/products/${id}`).set(H)).status).toBe(404);
  });

  it("keeps each store's products private to its business", async () => {
    const a = await store();
    const b = await store();
    const made = await a.owner.agent.post(`${a.base}/products`).set(H).send({ title: "Secret", costMinor: 1, priceMinor: 100 });
    expect((await b.owner.agent.get(`${a.base}/products`)).status).toBe(404);
    expect((await b.owner.agent.patch(`${b.base}/products/${made.body.product.id}`).set(H).send({ title: "Mine" })).status).toBe(404);
    expect((await b.owner.agent.get(`${a.base}/shopify.csv`)).status).toBe(404);
  });
});
