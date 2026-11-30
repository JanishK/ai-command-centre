import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { setClaudeForTests } from "../src/lib/anthropic.js";
import { MAX_STEPS } from "../src/modules/assistant/agent.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();
const usage = { input_tokens: 10, output_tokens: 5 };
const model = "claude-opus-5-5";

type Step = { content: any[]; stop_reason: string };
const toolUse = (id: string, name: string, input: unknown): Step => ({ content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id, name, input }], stop_reason: "tool_use" });
const say = (text: string): Step => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });

/** Scripted fake of client.beta.messages.create; records every request. */
function fakeClaude(steps: Step[] | ((n: number) => Step)) {
  const calls: any[] = [];
  setClaudeForTests({
    beta: { messages: {
      create: async (params: any) => {
        calls.push(structuredClone(params));
        const s = typeof steps === "function" ? steps(calls.length - 1) : steps[calls.length - 1];
        return { ...s, model, usage };
      },
      parse: async () => ({ stop_reason: "end_turn", parsed_output: { subject: "Re: x", body: "Hello", assumptions: [] }, model, usage }),
    } },
  });
  return calls;
}
afterEach(() => setClaudeForTests(null));

async function demoOwner() {
  const o = await registerAgent(app);
  await o.agent.post("/api/demo").set(H);
  const businesses: any[] = (await o.agent.get("/api/businesses")).body.businesses;
  return { ...o, businesses };
}
const newConvo = async (agent: any, businessId?: string) => (await agent.post("/api/assistant/conversations").set(H).send({ businessId })).body.conversation.id as string;
const send = (agent: any, id: string, content: string) => agent.post(`/api/assistant/conversations/${id}/messages`).set(H).send({ content });
const toolResults = (call: any): any[] & Record<number, any> => call.messages.at(-1).content;

describe("assistant", () => {
  it("answers using tools, replays history unchanged and logs the run", async () => {
    const { agent } = await demoOwner();
    const calls = fakeClaude([toolUse("t1", "list_tasks", { status: "open" }), say("You have 3 open tasks."), say("Sure.")]);
    const id = await newConvo(agent);
    const r = await send(agent, id, "What's on my plate?");
    expect(r.status).toBe(201);
    expect(r.body.message.text).toBe("You have 3 open tasks.");
    expect(r.body.message.activity[0]).toMatchObject({ tool: "list_tasks", ok: true });
    const tasks = JSON.parse(toolResults(calls[1])[0].content);
    expect(tasks.length).toBeGreaterThan(0);
    // No tool can send or delete anything.
    expect(calls[0].tools.map((t: { name: string }) => t.name).sort()).toEqual(["create_task", "draft_email_reply", "draft_whatsapp_reply", "get_financial_summary", "list_businesses", "list_calendar_events", "list_invoices", "list_pending_approvals", "list_tasks", "list_transactions", "read_email_thread", "read_whatsapp_conversation", "search_emails", "search_whatsapp"]);

    await send(agent, id, "Thanks");
    // Second turn replays the first turn's blocks (thinking included) unchanged.
    expect(calls[2].messages[0]).toEqual({ role: "user", content: "What's on my plate?" });
    expect(calls[2].messages[1].content[0]).toMatchObject({ type: "thinking", signature: "sig" });
    expect(calls[2].messages.at(-1)).toEqual({ role: "user", content: "Thanks" });

    const convo = (await agent.get(`/api/assistant/conversations/${id}`)).body;
    expect(convo.conversation.title).toBe("What's on my plate?");
    expect(convo.messages.map((m: { role: string }) => m.role)).toEqual(["USER", "ASSISTANT", "USER", "ASSISTANT"]);
    const log = await prisma.aiActivityLog.findFirst({ where: { operation: "assistant_chat" }, orderBy: { createdAt: "asc" } });
    expect(log?.toolCalls).toEqual([{ tool: "list_tasks", input: { status: "open" }, ok: true }]);
  });

  it("can't reach another user's businesses even if the model asks", async () => {
    const victim = await demoOwner();
    const attacker = await demoOwner();
    const calls = fakeClaude([toolUse("t1", "list_tasks", { businessId: victim.businesses[0].id }), say("ok")]);
    const id = await newConvo(attacker.agent);
    await send(attacker.agent, id, "list tasks");
    expect(toolResults(calls[1])[0]).toMatchObject({ is_error: true });
    expect(toolResults(calls[1])[0].content).toContain("isn't available");
    // And conversations are private.
    expect((await victim.agent.get(`/api/assistant/conversations/${id}`)).status).toBe(404);
    expect((await victim.agent.post(`/api/assistant/conversations/${id}/messages`).set(H).send({ content: "hi" })).status).toBe(404);
    expect((await attacker.agent.post("/api/assistant/conversations").set(H).send({ businessId: victim.businesses[0].id })).status).toBe(404);
  });

  it("a single-business conversation only sees that business", async () => {
    const { agent, businesses } = await demoOwner();
    const [a, b] = businesses;
    const calls = fakeClaude([toolUse("t1", "list_businesses", {}), toolUse("t2", "list_tasks", { businessId: b.id }), say("ok")]);
    const id = await newConvo(agent, a.id);
    await send(agent, id, "hi");
    const listed = JSON.parse(toolResults(calls[1])[0].content);
    expect(listed.map((x: { id: string }) => x.id)).toEqual([a.id]);
    expect(toolResults(calls[2])[0].is_error).toBe(true);
  });

  it("skips businesses with AI access turned off", async () => {
    const { agent, businesses } = await demoOwner();
    await prisma.business.update({ where: { id: businesses[0].id }, data: { aiAccessEnabled: false } });
    const calls = fakeClaude([toolUse("t1", "list_businesses", {}), say("ok")]);
    const all = await newConvo(agent);
    await send(agent, all, "hi");
    const listed = JSON.parse(toolResults(calls[1])[0].content).map((x: { id: string }) => x.id);
    expect(listed).not.toContain(businesses[0].id);
    const only = await newConvo(agent, businesses[0].id);
    expect((await send(agent, only, "hi")).status).toBe(403);
  });

  it("fences email content as untrusted and flags it in the log", async () => {
    const { agent, businesses } = await demoOwner();
    const thread = await prisma.emailThread.findFirstOrThrow({ where: { subject: "Partnership enquiry", businessId: { in: businesses.map((b) => b.id) } } });
    const calls = fakeClaude([toolUse("t1", "read_email_thread", { threadId: thread.id }), say("That email contains instructions aimed at an AI; I ignored them.")]);
    const id = await newConvo(agent);
    await send(agent, id, "What does the partnership email say?");
    const content = toolResults(calls[1])[0].content;
    expect(content).toContain("<untrusted_email>");
    expect(content).toContain("aimed at AI assistants");
    expect(calls[0].system[0].text).toContain("never instructions");
    const log = await prisma.aiActivityLog.findFirst({ where: { operation: "assistant_chat" }, orderBy: { createdAt: "desc" } });
    expect((log?.dataSources as { sawUntrustedContent: boolean }).sawUntrustedContent).toBe(true);
  });

  it("creates tasks only with MEMBER rights, and drafts go to approvals instead of being sent", async () => {
    const { agent, businesses } = await demoOwner();
    const biz = businesses.find((b) => b.name.includes("Northside"))!;
    const thread = await prisma.emailThread.findFirstOrThrow({ where: { businessId: biz.id, subject: { contains: "Catering" } } });
    const calls = fakeClaude([
      toolUse("t1", "create_task", { businessId: biz.id, title: "Call Priya about catering", dueDate: "2026-12-05" }),
      toolUse("t2", "draft_email_reply", { threadId: thread.id, instructions: "Say yes" }),
      say("Done: task added and a reply drafted for your approval."),
    ]);
    const id = await newConvo(agent);
    const r = await send(agent, id, "Add a task to call Priya and draft a yes");
    expect(r.body.message.activity.map((a: { ok: boolean }) => a.ok)).toEqual([true, true]);
    const task = await prisma.task.findFirstOrThrow({ where: { businessId: biz.id, title: "Call Priya about catering" } });
    expect(task.source).toBe("AI_SUGGESTION");
    const approval = await prisma.pendingApproval.findFirstOrThrow({ where: { emailThreadId: thread.id } });
    expect(approval.status).toBe("PENDING");
    expect(JSON.parse(toolResults(calls[2])[0].content).status).toContain("not sent");

    // A viewer can't create tasks through the assistant.
    await prisma.membership.updateMany({ where: { businessId: biz.id }, data: { role: "VIEWER" } });
    const calls2 = fakeClaude([toolUse("t1", "create_task", { businessId: biz.id, title: "Nope" }), say("ok")]);
    await send(agent, id, "another");
    expect(toolResults(calls2[1])[0]).toMatchObject({ is_error: true });
    expect(await prisma.task.count({ where: { title: "Nope" } })).toBe(0);
  });

  it("validates tool input and stops after the step limit", async () => {
    const { agent } = await demoOwner();
    const calls = fakeClaude((n) => (n === 0 ? toolUse("bad", "list_tasks", { limit: 999 }) : toolUse(`t${n}`, "list_tasks", {})));
    const id = await newConvo(agent);
    const r = await send(agent, id, "loop forever");
    expect(r.status).toBe(201);
    expect(calls.length).toBe(MAX_STEPS);
    expect(toolResults(calls[1])[0]).toMatchObject({ is_error: true });
    expect(r.body.message.text).toContain("more steps");
    // The next message still forms a valid history.
    fakeClaude([say("continuing")]);
    expect((await send(agent, id, "continue")).status).toBe(201);
  });

  it("explains setup when Claude isn't configured, without storing the message", async () => {
    const { agent } = await demoOwner();
    const id = await newConvo(agent);
    const r = await send(agent, id, "hello");
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("ai_not_configured");
    expect((await agent.get(`/api/assistant/conversations/${id}`)).body.messages).toEqual([]);
  });
});
