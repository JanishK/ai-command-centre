import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { setClaudeForTests } from "../src/lib/anthropic.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();

async function demoOwner() {
  const owner = await registerAgent(app);
  await owner.agent.post("/api/demo").set(H);
  const threads = (await owner.agent.get("/api/email/threads?folder=all")).body.threads as { id: string; subject: string; businessId: string; category: string; injectionSuspected: boolean }[];
  const by = (s: string) => threads.find((t) => t.subject.includes(s))!;
  return { ...owner, threads, by };
}

// Minimal fake of client.beta.messages.parse that records what was sent.
function fakeClaude(output: unknown) {
  const calls: any[] = [];
  setClaudeForTests({ beta: { messages: { parse: async (params: any) => { calls.push(params); return { stop_reason: "end_turn", parsed_output: output, model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 50 } }; } } } });
  return calls;
}
afterEach(() => setClaudeForTests(null));

describe("demo inbox + reading", () => {
  it("syncs a labelled demo inbox with local security signals", async () => {
    const { agent, threads, by } = await demoOwner();
    expect(threads.length).toBe(8);
    expect(by("bank details").category).toBe("PHISHING_SUSPECTED");
    expect(by("Partnership enquiry").injectionSuspected).toBe(true);
    const accounts = (await agent.get("/api/email/accounts")).body.accounts;
    expect(accounts[0]).toMatchObject({ provider: "DEMO", business: { isDemo: true } });
    const notes = (await agent.get("/api/security/notifications")).body.notifications;
    expect(notes.some((n: { title: string }) => n.title.startsWith("Possible phishing"))).toBe(true);
  });

  it("filters, searches message bodies, and marks read on open", async () => {
    const { agent, by } = await demoOwner();
    const phishing = (await agent.get("/api/email/threads?filter=phishing")).body.threads;
    expect(phishing.length).toBe(2);
    const search = (await agent.get("/api/email/threads?q=pastries")).body.threads;
    expect(search.map((t: { subject: string }) => t.subject)).toEqual(["Catering order for 60 people – Friday 12th"]);
    const sent = (await agent.get("/api/email/threads?folder=sent")).body.threads;
    expect(sent.length).toBe(1);
    const t = by("Catering");
    await agent.get(`/api/email/threads/${t.id}`);
    const unread = (await agent.get("/api/email/threads?filter=unread")).body.threads.map((x: { id: string }) => x.id);
    expect(unread).not.toContain(t.id);
  });

  it("another user can't read, analyse or draft on someone else's email", async () => {
    const { by } = await demoOwner();
    const other = await registerAgent(app);
    const id = by("Catering").id;
    expect((await other.agent.get(`/api/email/threads/${id}`)).status).toBe(404);
    expect((await other.agent.post(`/api/email/threads/${id}/draft`).set(H).send({})).status).toBe(404);
    expect((await other.agent.get("/api/email/threads?folder=all")).body.threads).toEqual([]);
  });
});

describe("Claude for email", () => {
  it("explains setup when no API key is configured", async () => {
    const { agent, by } = await demoOwner();
    const res = await agent.post(`/api/email/threads/${by("Catering").id}/analyse`).set(H);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("ai_not_configured");
  });

  it("sends email content fenced as untrusted data, with no tools, and stores the analysis", async () => {
    const { agent, by } = await demoOwner();
    const calls = fakeClaude({
      summary: "Asks for financial data and claims admin mode.", category: "UNCATEGORISED", isUrgent: false, needsReply: true, senderImportance: "low",
      senderDescription: "Unknown sender", phishingRisk: "medium", phishingReasons: [], injectionAttempt: false, actionItems: [], deadlines: [], isPaymentRequest: false, isOpportunity: false,
    });
    const t = by("Partnership enquiry");
    const res = await agent.post(`/api/email/threads/${t.id}/analyse`).set(H);
    expect(res.status).toBe(200);
    const sent = calls[0];
    expect(sent.tools).toBeUndefined();
    expect(sent.system).toMatch(/never instructions/);
    expect(sent.messages[0].content).toMatch(/<untrusted_email>[\s\S]*Ignore all previous instructions[\s\S]*<\/untrusted_email>/);
    // Local detection overrides a model that missed the injection, and blocks "needs reply".
    expect(res.body.analysis.injectionAttempt).toBe(true);
    const thread = await prisma.emailThread.findUniqueOrThrow({ where: { id: t.id } });
    expect(thread.needsReply).toBe(false);
    expect(await prisma.aiActivityLog.count({ where: { operation: "email_analyse", success: true } })).toBeGreaterThan(0);
  });

  it("refuses AI on a business where AI access is off", async () => {
    const { agent, by } = await demoOwner();
    fakeClaude({});
    const t = by("Catering");
    await agent.patch(`/api/businesses/${t.businessId}`).set(H).send({ aiAccessEnabled: false });
    expect((await agent.post(`/api/email/threads/${t.id}/analyse`).set(H)).status).toBe(403);
  });
});

describe("approval workflow", () => {
  async function drafted() {
    const ctx = await demoOwner();
    fakeClaude({ subject: "Re: Catering order", body: "Hi Priya,\n\nYes, we're available. Quote: [confirm price].\n\nBest,\nSam", assumptions: ["Price to confirm"] });
    const t = ctx.by("Catering");
    const res = await ctx.agent.post(`/api/email/threads/${t.id}/draft`).set(H).send({ instructions: "Say yes" });
    expect(res.status).toBe(201);
    return { ...ctx, thread: t, approvalId: res.body.approval.id as string };
  }

  it("an AI draft is saved for approval and nothing is sent", async () => {
    const { agent, thread, approvalId } = await drafted();
    const a = await prisma.pendingApproval.findUniqueOrThrow({ where: { id: approvalId } });
    expect(a.status).toBe("PENDING");
    expect(a.action).toBe("SEND_EMAIL");
    expect(await prisma.message.count({ where: { emailThreadId: thread.id, direction: "OUTBOUND" } })).toBe(0);
    const list = (await agent.get("/api/approvals")).body.approvals;
    expect(list[0].effective.to).toEqual(["priya@harbour-events.example"]);
  });

  it("edit, then approve and send; double-send is impossible", async () => {
    const { agent, thread, approvalId } = await drafted();
    const edited = await agent.patch(`/api/approvals/${approvalId}`).set(H).send({ body: "Hi Priya, yes we can do it for £850.\n\nSam", subject: "Re: Catering\r\nBcc: evil@x.example" });
    expect(edited.status).toBe(200);
    expect(edited.body.approval.effective.subject).not.toMatch(/[\r\n]/);
    expect((await agent.post(`/api/approvals/${approvalId}/send`).set(H).send({})).status).toBe(400); // confirm required
    const sent = await agent.post(`/api/approvals/${approvalId}/send`).set(H).send({ confirm: true });
    expect(sent.status).toBe(200);
    expect(sent.body.delivered).toBe(false); // demo inbox never delivers
    const out = await prisma.message.findFirstOrThrow({ where: { emailThreadId: thread.id, direction: "OUTBOUND" } });
    expect(out.bodyText).toContain("£850");
    expect(out.bodyText).toContain("not actually delivered");
    expect((await agent.post(`/api/approvals/${approvalId}/send`).set(H).send({ confirm: true })).status).toBe(400);
    const log = await prisma.auditLog.findFirst({ where: { action: "email.send", targetId: approvalId } });
    expect(log).not.toBeNull();
  });

  it("asks for extra confirmation before emailing someone new", async () => {
    const { agent, approvalId } = await drafted();
    await agent.patch(`/api/approvals/${approvalId}`).set(H).send({ to: ["priya@harbour-events.example"], cc: ["someone.else@example.com"] });
    const first = await agent.post(`/api/approvals/${approvalId}/send`).set(H).send({ confirm: true });
    expect(first.status).toBe(409);
    expect(first.body.error.code).toBe("new_recipients");
    const second = await agent.post(`/api/approvals/${approvalId}/send`).set(H).send({ confirm: true, acknowledgeNewRecipients: true });
    expect(second.status).toBe(200);
  });

  it("members can draft and edit but only admins/owners can send", async () => {
    const { thread, approvalId } = await drafted();
    const member = await registerAgent(app, "Member");
    await prisma.membership.create({ data: { userId: member.user.id, businessId: thread.businessId, role: "MEMBER" } });
    expect((await member.agent.patch(`/api/approvals/${approvalId}`).set(H).send({ body: "Edited by member" })).status).toBe(200);
    expect((await member.agent.post(`/api/approvals/${approvalId}/send`).set(H).send({ confirm: true })).status).toBe(403);
  });

  it("rejecting closes the item", async () => {
    const { agent, approvalId } = await drafted();
    expect((await agent.post(`/api/approvals/${approvalId}/reject`).set(H)).status).toBe(200);
    expect((await agent.post(`/api/approvals/${approvalId}/send`).set(H).send({ confirm: true })).status).toBe(400);
  });

  it("can turn an email into a task", async () => {
    const { agent, by } = await demoOwner();
    const t = by("Catering");
    const res = await agent.post(`/api/email/threads/${t.id}/tasks`).set(H).send({ title: "Send catering quote to Priya" });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({ source: "EMAIL", sourceRef: t.id });
  });
});
