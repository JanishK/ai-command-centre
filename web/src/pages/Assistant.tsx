import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, MessageSquarePlus, Send, Sparkles, Trash2, TriangleAlert, Wrench } from "lucide-react";
import { del, get, post } from "@/lib/api";
import type { Business } from "@/lib/types";
import { relative } from "@/lib/format";
import { Alert, BusinessDot, Button, Card, DemoBadge, EmptyState, ErrorText, PageHeader, Select, Skeleton, Textarea, cn } from "@/components/ui";
import { Markdownish } from "@/components/Markdownish";

interface Conversation { id: string; title: string; businessId: string | null; updatedAt: string; business?: { name: string; brandColor: string; isDemo: boolean } | null }
interface Activity { tool: string; summary: string; ok: boolean }
interface ChatMessage { id: string; role: "USER" | "ASSISTANT"; text: string; activity: Activity[]; createdAt: string; pending?: boolean }

const SUGGESTIONS = [
  "What needs my attention today?",
  "Which invoices are overdue, and who owes the most?",
  "Summarise this month's income and expenses for each business",
  "Which emails need a reply? Draft one for the most urgent",
];

function Activities({ items }: { items: Activity[] }) {
  if (!items.length) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-1.5">
      {items.map((a, i) => (
        <li key={i} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]", a.ok ? "bg-surface-2 text-muted" : "bg-danger/10 text-danger")}>
          {a.ok ? (a.tool === "create_task" || a.tool === "draft_email_reply" ? <CheckCircle2 className="size-3 text-success" /> : <Wrench className="size-3" />) : <TriangleAlert className="size-3" />}
          {a.summary}
        </li>
      ))}
    </ul>
  );
}

function Chat({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["assistant", id], queryFn: () => get<{ conversation: Conversation; messages: ChatMessage[] }>(`/assistant/conversations/${id}`) });
  const [draft, setDraft] = useState("");
  const [optimistic, setOptimistic] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const send = useMutation({
    mutationFn: (content: string) => post<{ message: ChatMessage }>(`/assistant/conversations/${id}/messages`, { content }),
    onMutate: (content) => { setOptimistic(content); setDraft(""); },
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ["assistant", id] }); qc.invalidateQueries({ queryKey: ["assistant-list"] });
      if (d.message.activity.some((a) => a.tool === "create_task" && a.ok)) { qc.invalidateQueries({ queryKey: ["tasks"] }); qc.invalidateQueries({ queryKey: ["overview"] }); }
      if (d.message.activity.some((a) => a.tool === "draft_email_reply" && a.ok)) qc.invalidateQueries({ queryKey: ["approvals"] });
    },
    onError: (_e, content) => setDraft(content),
    onSettled: () => setOptimistic(null),
  });
  const messages = [...(q.data?.messages ?? []), ...(optimistic ? [{ id: "pending", role: "USER" as const, text: optimistic, activity: [], createdAt: new Date().toISOString() }] : [])];
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages.length, send.isPending]);
  const submit = (text = draft) => { if (text.trim() && !send.isPending) send.mutate(text.trim()); };
  const drafted = q.data?.messages.some((m) => m.activity.some((a) => a.tool === "draft_email_reply" && a.ok));

  if (q.isLoading) return <div className="space-y-3 p-5"><Skeleton className="h-16" /><Skeleton className="h-24" /></div>;
  if (q.error) return <div className="p-5"><ErrorText error={q.error} /></div>;
  const c = q.data!.conversation;

  return (
    <div className="flex h-full min-h-[60vh] flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-xs text-muted">
        {c.business ? <><BusinessDot color={c.business.brandColor} />{c.business.name}{c.business.isDemo && <DemoBadge />}</> : <>All businesses</>}
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
        {messages.length === 0 && (
          <div className="mx-auto max-w-lg pt-6 text-center">
            <div className="mx-auto grid size-10 place-items-center rounded-full bg-accent-soft"><Sparkles className="size-5 text-accent" /></div>
            <p className="mt-3 font-medium">Ask about your businesses</p>
            <p className="mt-1 text-[13px] text-muted">Claude can look up your finances, invoices, tasks, calendar and email, add tasks, and draft replies for your approval. It can't send, pay or delete anything.</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {SUGGESTIONS.map((s) => <button key={s} onClick={() => submit(s)} className="rounded-lg border border-border bg-surface px-3 py-2 text-left text-[13px] hover:bg-surface-2">{s}</button>)}
            </div>
          </div>
        )}
        {messages.map((m) => m.role === "USER" ? (
          <div key={m.id} className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[13.5px] text-accent-fg">{m.text}</p></div>
        ) : (
          <div key={m.id} className="flex gap-2.5">
            <div className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft"><Bot className="size-4 text-accent" /></div>
            <div className="min-w-0 flex-1 break-words">
              <Activities items={m.activity} />
              <Markdownish text={m.text} />
            </div>
          </div>
        ))}
        {send.isPending && (
          <div className="flex gap-2.5">
            <div className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft"><Bot className="size-4 animate-pulse text-accent" /></div>
            <p className="pt-1 text-[13px] text-muted">Looking into it…</p>
          </div>
        )}
        <div ref={bottom} />
      </div>
      <div className="border-t border-border p-3">
        <ErrorText error={send.error} />
        {drafted && <p className="mb-2 text-xs text-muted">Drafted replies are waiting in <Link to="/emails?tab=approvals" className="font-medium text-accent hover:underline">Emails › Awaiting approval</Link>. Nothing has been sent.</p>}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
            placeholder="Ask Claude…" rows={1} maxLength={4000} className="max-h-40 min-h-10 flex-1 resize-none text-[13.5px]" aria-label="Message" />
          <Button type="submit" icon={Send} loading={send.isPending} disabled={!draft.trim()} aria-label="Send" />
        </form>
        <p className="mt-1.5 text-[11px] text-muted">AI can make mistakes. Answers are based on the records in this app; check anything important.</p>
      </div>
    </div>
  );
}

export function AssistantPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const active = params.get("c");
  const [scope, setScope] = useState("all");
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => get<{ configured: boolean }>("/ai/status") });
  const list = useQuery({ queryKey: ["assistant-list"], queryFn: () => get<{ conversations: Conversation[] }>("/assistant/conversations") });
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const open = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true });
  const create = useMutation({
    mutationFn: () => post<{ conversation: Conversation }>("/assistant/conversations", scope === "all" ? {} : { businessId: scope }),
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ["assistant-list"] }); open(d.conversation.id); },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/assistant/conversations/${id}`), onSuccess: (_d, id) => { qc.invalidateQueries({ queryKey: ["assistant-list"] }); if (id === active) open(null); } });
  const aiOff = (businesses.data?.businesses ?? []).filter((b) => !b.aiAccessEnabled);

  return (
    <>
      <PageHeader title="AI Assistant" description="Ask questions about your businesses and get small jobs done. Anything outward-facing waits for your approval." />
      {status.data && !status.data.configured && (
        <div className="mb-4"><Alert tone="accent" icon={Sparkles} title="Connect Claude to use the assistant">Add ANTHROPIC_API_KEY to the server's settings and redeploy. <Link to="/integrations" className="font-medium underline">Setup steps</Link></Alert></div>
      )}
      {aiOff.length > 0 && <p className="mb-3 text-xs text-muted">AI access is off for {aiOff.map((b) => b.name).join(", ")}, so the assistant can't see {aiOff.length === 1 ? "it" : "them"}.</p>}
      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className={cn("space-y-3", active && "hidden lg:block")}>
          <Card className="space-y-2 p-3">
            <label className="block text-xs text-muted">New conversation about
              <Select value={scope} onChange={(e) => setScope(e.target.value)} className="mt-1 text-[13px]">
                <option value="all">All businesses</option>
                {(businesses.data?.businesses ?? []).filter((b) => b.aiAccessEnabled).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </label>
            <Button className="w-full" icon={MessageSquarePlus} loading={create.isPending} onClick={() => create.mutate()}>New conversation</Button>
            <ErrorText error={create.error} />
          </Card>
          <div>
            <p className="mb-1.5 px-2 text-xs font-medium uppercase tracking-wide text-muted">Recent</p>
            {list.isLoading ? <Skeleton className="h-24" /> : list.data?.conversations.length ? (
              <ul className="space-y-0.5">
                {list.data.conversations.map((c) => (
                  <li key={c.id} className="group flex items-center">
                    <button onClick={() => open(c.id)} className={cn("min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left", active === c.id ? "bg-surface-2" : "hover:bg-surface-2/60")}>
                      <p className="truncate text-[13px] font-medium">{c.title}</p>
                      <p className="flex items-center gap-1 truncate text-[11px] text-muted">{c.business ? <><BusinessDot color={c.business.brandColor} />{c.business.name}</> : "All businesses"} · {relative(c.updatedAt)}</p>
                    </button>
                    <button onClick={() => remove.mutate(c.id)} className="rounded p-1.5 text-muted opacity-0 hover:text-danger focus:opacity-100 group-hover:opacity-100" aria-label={`Delete "${c.title}"`}><Trash2 className="size-3.5" /></button>
                  </li>
                ))}
              </ul>
            ) : <p className="px-2 text-[13px] text-muted">No conversations yet.</p>}
          </div>
        </aside>
        <Card className={cn("overflow-hidden", !active && "hidden lg:block")}>
          {active ? <>
            <div className="border-b border-border px-3 py-1.5 lg:hidden"><Button size="sm" variant="ghost" onClick={() => open(null)}>← Conversations</Button></div>
            <Chat key={active} id={active} />
          </> : <EmptyState icon={Bot} title="Start a conversation" action={<Button icon={MessageSquarePlus} loading={create.isPending} onClick={() => create.mutate()}>New conversation</Button>}>Choose which business to talk about, or ask across all of them.</EmptyState>}
        </Card>
      </div>
    </>
  );
}
