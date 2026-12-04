import { readFile } from "node:fs/promises";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { encrypt } from "../src/lib/crypto.js";
import { setClaudeForTests } from "../src/lib/anthropic.js";
import { objectPath } from "../src/lib/storage.js";
import { parseGoogleEvent, parseGraphEvent, sendEventReminders, syncCalendar } from "../src/modules/calendar/sync.js";
import { scopesGrantCalendar } from "../src/modules/email/oauth.js";
import { detectType } from "../src/modules/documents/service.js";
import { H, registerAgent } from "./helpers.js";

const app = createApp();
afterEach(() => { vi.unstubAllGlobals(); setClaudeForTests(null); });
const DAY = 86_400_000;

async function owner(name = "Test Cafe") {
  const o = await registerAgent(app);
  const biz = (await o.agent.post("/api/businesses").set(H).send({ name })).body.business;
  return { ...o, biz };
}

describe("calendar", () => {
  it("creates, lists by overlapping range, edits and deletes local events within the business", async () => {
    const { agent, biz } = await owner();
    const start = new Date(Date.now() + 3 * DAY);
    const r = await agent.post(`/api/businesses/${biz.id}/calendar/events`).set(H).send({ title: "VAT return due", startsAt: start, endsAt: new Date(start.getTime() + DAY), allDay: true, isImportant: true });
    expect(r.status).toBe(201);
    expect((await agent.post(`/api/businesses/${biz.id}/calendar/events`).set(H).send({ title: "x", startsAt: start, endsAt: new Date(start.getTime() - 1) })).status).toBe(400);
    const list = (await agent.get("/api/calendar/events").query({ from: new Date(start.getTime() + DAY / 2).toISOString(), to: new Date(start.getTime() + 2 * DAY).toISOString() })).body;
    expect(list.events.map((e: { title: string }) => e.title)).toEqual(["VAT return due"]);
    expect((await agent.get("/api/calendar/events").query({ from: "2026-01-01", to: "2028-01-01" })).status).toBe(400);
    expect((await agent.patch(`/api/businesses/${biz.id}/calendar/events/${r.body.event.id}`).set(H).send({ location: "HMRC online" })).body.event.location).toBe("HMRC online");

    const other = await owner("Other");
    expect((await other.agent.get("/api/calendar/events").query({ from: new Date().toISOString(), to: new Date(Date.now() + 10 * DAY).toISOString() })).body.events).toEqual([]);
    expect((await other.agent.delete(`/api/businesses/${other.biz.id}/calendar/events/${r.body.event.id}`).set(H)).status).toBe(404);
    expect((await agent.delete(`/api/businesses/${biz.id}/calendar/events/${r.body.event.id}`).set(H)).status).toBe(200);
  });

  it("reminds owners once about important events in the next 24 hours", async () => {
    const { agent, biz } = await owner();
    const soon = new Date(Date.now() + 3 * 3600_000);
    await agent.post(`/api/businesses/${biz.id}/calendar/events`).set(H).send({ title: "Insurance renewal", startsAt: soon, endsAt: new Date(soon.getTime() + 3600_000), isImportant: true });
    await agent.post(`/api/businesses/${biz.id}/calendar/events`).set(H).send({ title: "Coffee", startsAt: soon, endsAt: new Date(soon.getTime() + 3600_000) });
    await sendEventReminders();
    await sendEventReminders();
    const notes = (await agent.get("/api/security/notifications")).body.notifications.filter((n: { title: string }) => n.title.startsWith("Coming up"));
    expect(notes.map((n: { title: string }) => n.title)).toEqual(["Coming up: Insurance renewal"]);
  });

  it("parses Google and Microsoft events, including all-day and cancelled ones", () => {
    expect(parseGoogleEvent({ id: "g1", summary: "Standup", start: { dateTime: "2026-12-10T09:00:00Z" }, end: { dateTime: "2026-12-10T09:15:00Z" }, htmlLink: "javascript:alert(1)" })).toMatchObject({ allDay: false, title: "Standup", htmlLink: null });
    expect(parseGoogleEvent({ id: "g2", start: { date: "2026-12-25" }, end: { date: "2026-12-26" } })).toMatchObject({ allDay: true, title: "(No title)" });
    expect(parseGoogleEvent({ id: "g3", status: "cancelled", start: { date: "2026-12-25" }, end: { date: "2026-12-26" } })).toBeNull();
    expect(parseGraphEvent({ id: "m1", subject: "Board", start: { dateTime: "2026-12-10T09:00:00.0000000" }, end: { dateTime: "2026-12-10T10:00:00.0000000" } })!.startsAt.toISOString()).toBe("2026-12-10T09:00:00.000Z");
    expect(scopesGrantCalendar("GOOGLE", "openid https://www.googleapis.com/auth/calendar.events.readonly")).toBe(true);
    expect(scopesGrantCalendar("MICROSOFT", "Mail.Read Calendars.Read")).toBe(true);
    expect(scopesGrantCalendar("GOOGLE", "https://www.googleapis.com/auth/gmail.readonly")).toBe(false);
  });

  it("mirrors a connected Google calendar read-only and removes events deleted there", async () => {
    const { agent, biz, user } = await owner();
    const integration = await prisma.integration.create({ data: { businessId: biz.id, provider: "GOOGLE", status: "CONNECTED", scopes: "openid https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.events.readonly", displayName: "me@cafe.test", connectedById: user.id } });
    await prisma.oAuthCredential.create({ data: { integrationId: integration.id, accessTokenEnc: encrypt("tok"), expiresAt: new Date(Date.now() + 3600_000) } });
    const account = await prisma.emailAccount.create({ data: { businessId: biz.id, integrationId: integration.id, provider: "GOOGLE", address: "me@cafe.test", canReadCalendar: true } });
    const when = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
    let items = [
      { id: "e1", summary: "Supplier call", start: { dateTime: when(24) }, end: { dateTime: when(25) } },
      { id: "e2", summary: "Dentist", start: { dateTime: when(48) }, end: { dateTime: when(49) } },
    ];
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method ?? "GET"} ${url.split("?")[0]}`);
      return new Response(JSON.stringify({ items }), { status: 200 });
    }));
    expect(await syncCalendar(account.id)).toEqual({ synced: 2 });
    items = [items[0]!];
    await syncCalendar(account.id);
    expect(calls.every((c) => c === "GET https://www.googleapis.com/calendar/v3/calendars/primary/events")).toBe(true);
    const events = await prisma.calendarEvent.findMany({ where: { businessId: biz.id } });
    expect(events.map((e) => e.title)).toEqual(["Supplier call"]);
    // Synced events can be starred but not changed or deleted here.
    expect((await agent.patch(`/api/businesses/${biz.id}/calendar/events/${events[0]!.id}`).set(H).send({ title: "Hacked" })).status).toBe(400);
    expect((await agent.patch(`/api/businesses/${biz.id}/calendar/events/${events[0]!.id}`).set(H).send({ isImportant: true })).status).toBe(200);
    expect((await agent.delete(`/api/businesses/${biz.id}/calendar/events/${events[0]!.id}`).set(H)).status).toBe(400);
    // Turning calendar access off removes the mirrored events and forgets the scope.
    expect((await agent.delete(`/api/email/accounts/${account.id}/calendar`).set(H)).body).toEqual({ ok: true, deleted: 1 });
    expect((await prisma.integration.findUniqueOrThrow({ where: { id: integration.id } })).scopes).not.toContain("calendar");
  });
});

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const upload = (agent: ReturnType<typeof request.agent>, businessId: string, body: Buffer, fileName: string, extra: Record<string, string> = {}) =>
  agent.post(`/api/businesses/${businessId}/documents`).query({ fileName, ...extra }).set(H).set("content-type", "application/octet-stream").send(body);

describe("documents", () => {
  it("detects file types from content and refuses risky ones", () => {
    expect(detectType(PDF, "contract.pdf")?.mime).toBe("application/pdf");
    expect(detectType(PDF, "contract.exe")?.mime).toBe("application/pdf"); // content decides, not the name
    expect(detectType(Buffer.from("<svg onload=alert(1)>"), "logo.svg")).toBeNull();
    expect(detectType(Buffer.from("<html><script>x</script>"), "notes.txt")).toBeNull();
    expect(detectType(Buffer.from("MZ\x90\x00"), "invoice.pdf")).toBeNull();
    expect(detectType(Buffer.from("date,amount\n2026-01-01,5\n"), "a.csv")).toMatchObject({ mime: "text/csv" });
    expect(detectType(Buffer.from("PK\x03\x04[Content_Types].xml word/vbaProject.bin"), "macro.docx")).toBeNull();
  });

  it("stores uploads encrypted, serves them only to members with safe headers, and trashes before deleting", async () => {
    const { agent, biz } = await owner();
    const up = await upload(agent, biz.id, PDF, "Lease agreement.pdf", { kind: "CONTRACT" });
    expect(up.status).toBe(201);
    expect(up.body.document).toMatchObject({ title: "Lease agreement", kind: "CONTRACT", mimeType: "application/pdf", sizeBytes: PDF.length });
    const row = await prisma.document.findUniqueOrThrow({ where: { id: up.body.document.id } });
    const onDisk = await readFile(objectPath(row.storageKey));
    expect(onDisk.includes(Buffer.from("%PDF"))).toBe(false); // encrypted at rest

    const dl = await agent.get(`/api/documents/${row.id}/download`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); });
    expect(dl.status).toBe(200);
    expect(Buffer.compare(dl.body, PDF)).toBe(0);
    expect(dl.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(dl.headers["x-content-type-options"]).toBe("nosniff");
    expect(dl.headers["content-security-policy"]).toContain("sandbox");
    expect(dl.headers["cache-control"]).toContain("no-store");

    expect((await upload(agent, biz.id, Buffer.from("<svg/>"), "x.svg")).status).toBe(415);
    expect((await upload(agent, biz.id, Buffer.alloc(0), "x.pdf")).status).toBe(400);

    const other = await owner("Other");
    expect((await other.agent.get(`/api/documents/${row.id}/download`)).status).toBe(404);
    expect((await other.agent.get("/api/documents")).body.documents).toEqual([]);
    expect((await upload(other.agent, biz.id, PDF, "x.pdf")).status).toBe(404);
    const viewer = await registerAgent(app);
    await prisma.membership.create({ data: { userId: viewer.user.id, businessId: biz.id, role: "VIEWER" } });
    expect((await viewer.agent.get(`/api/documents/${row.id}/download`)).status).toBe(200);
    expect((await upload(viewer.agent, biz.id, PDF, "x.pdf")).status).toBe(403);
    expect((await request(app).get(`/api/documents/${row.id}/download`)).status).toBe(401);

    expect((await agent.delete(`/api/documents/${row.id}/permanent`).set(H)).status).toBe(400); // trash first
    await agent.delete(`/api/documents/${row.id}`).set(H);
    expect((await agent.get("/api/documents")).body.documents).toEqual([]);
    expect((await agent.get("/api/documents").query({ trash: "1" })).body.documents.length).toBe(1);
    expect((await agent.get(`/api/documents/${row.id}/download`)).status).toBe(404);
    expect((await agent.delete(`/api/documents/${row.id}/permanent`).set(H)).status).toBe(200);
    await expect(readFile(objectPath(row.storageKey))).rejects.toThrow();
  });

  it("text files are searchable; deleting a business removes its stored files", async () => {
    const { agent, biz } = await owner("Delete Me");
    const up = await upload(agent, biz.id, Buffer.from("Supplier: Bean Co\nPayment terms 30 days"), "terms.txt");
    expect((await agent.get("/api/documents").query({ q: "bean co" })).body.documents.length).toBe(1);
    const row = await prisma.document.findUniqueOrThrow({ where: { id: up.body.document.id } });
    await agent.delete(`/api/businesses/${biz.id}`).set(H).send({ confirmName: "Delete Me" });
    await expect(readFile(objectPath(row.storageKey))).rejects.toThrow();
  });

  it("Claude summarises a PDF as an untrusted document block and saves the structured result", async () => {
    const { agent, biz } = await owner();
    const up = await upload(agent, biz.id, PDF, "invoice.pdf");
    let sent: any;
    const output = { summary: "Invoice for coffee.", documentType: "invoice", parties: ["Bean Co"], keyDates: [{ date: "2026-12-31", label: "Due" }], amounts: [{ label: "Total", amount: "120.00", currency: "GBP" }], actionItems: ["Pay by 31 Dec"], risks: [], injectionAttempt: false };
    setClaudeForTests({ beta: { messages: { parse: async (p: any) => { sent = p; return { stop_reason: "end_turn", parsed_output: output, model: "m", usage: { input_tokens: 1, output_tokens: 1 } }; } } } } as any);
    const r = await agent.post(`/api/documents/${up.body.document.id}/analyse`).set(H).send({});
    expect(r.status).toBe(200);
    expect(r.body.analysis).toEqual(output);
    expect(sent.messages[0].content[0]).toMatchObject({ type: "document", source: { type: "base64", media_type: "application/pdf" } });
    expect(sent.system).toContain("untrusted");
    expect(sent.tools).toBeUndefined();
    const log = await prisma.aiActivityLog.findFirstOrThrow({ where: { businessId: biz.id, operation: "document_analyse" } });
    expect(log.success).toBe(true);
  });
});
