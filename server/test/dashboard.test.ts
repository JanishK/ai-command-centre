import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();

describe("dashboard + demo mode", () => {
  it("empty account reports no data and unconnected sources (no invented numbers)", async () => {
    const { agent } = await registerAgent(app);
    const res = await agent.get("/api/dashboard");
    expect(res.status).toBe(200);
    expect(res.body.hasFinancialData).toBe(false);
    expect(res.body.email).toEqual({ connected: false });
    expect(res.body.whatsapp).toEqual({ connected: false });
    expect(res.body.containsDemoData).toBe(false);
  });

  it("demo data is flagged, aggregates correctly, and can be removed", async () => {
    const { agent } = await registerAgent(app);
    await agent.post("/api/demo").set(H);
    const res = await agent.get("/api/dashboard");
    expect(res.body.containsDemoData).toBe(true);
    expect(res.body.businesses.count).toBe(3);
    expect(res.body.finance.monthIncomeMinor).toBeGreaterThan(0);
    expect(res.body.finance.cashflow).toHaveLength(6);
    const sumByBiz = res.body.finance.revenueByBusiness.reduce((s: number, b: { incomeMinor: number }) => s + b.incomeMinor, 0);
    expect(sumByBiz).toBe(res.body.finance.monthIncomeMinor);
    expect(res.body.finance.overdueInvoiceCount).toBeGreaterThanOrEqual(3);

    const cleared = await agent.delete("/api/demo").set(H);
    expect(cleared.body.removed).toBe(3);
    expect((await agent.get("/api/dashboard")).body.businesses.count).toBe(0);
  });

  it("AI briefing explains setup when no API key is configured", async () => {
    const { agent } = await registerAgent(app);
    await agent.post("/api/businesses").set(H).send({ name: "AI Test" });
    const res = await agent.post("/api/ai/briefing").set(H).send({});
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("ai_not_configured");
  });

  it("integrations never report connected without a real connection", async () => {
    const { agent } = await registerAgent(app);
    const res = await agent.get("/api/integrations");
    for (const i of res.body.integrations) expect(i.connections).toEqual([]);
  });
});
