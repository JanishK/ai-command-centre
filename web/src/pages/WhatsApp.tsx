import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Check, Clock, ListTodo, MessageCircle, Search, Send, ShieldAlert, Sparkles, Wand2, X } from "lucide-react";
import { ApiError, get, patch, post } from "@/lib/api";
import { dateTime, relative } from "@/lib/format";
import { Alert, Badge, BusinessDot, Button, Card, DemoBadge, EmptyState, ErrorText, Input, Modal, PageHeader, Skeleton, Textarea, cn } from "@/components/ui";

interface Window { open: boolean; closesAt: string | null }
interface Convo {
  id: string; contactName: string | null; waContactId: string; lastMessageAt: string; unreadCount: number; needsReply: boolean; isUrgent: boolean; injectionSuspected: boolean; aiSummary: string | null;
  business: { name: string; brandColor: string; isDemo: boolean }; number: { displayPhone: string | null; isDemo: boolean } | null; lastMessage: { bodyText: string; direction: string } | null; window: Window;
}
interface WaMessage { id: string; direction: "INBOUND" | "OUTBOUND"; bodyText: string; sentAt: string }
interface WaAnalysis { summary: string; intent: string; isUrgent: boolean; needsReply: boolean; sentiment: string; injectionAttempt: boolean; actionItems: string[] }
interface WaApproval { id: string; status: string; failureReason: string | null; createdAt: string; effective: { body: string; assumptions?: string[] } | null; aiResponse: { createdAt: string } | null }
interface ConvoDetail extends Omit<Convo, "lastMessage"> { messages: WaMessage[]; aiAnalysis: WaAnalysis | null; number: { displayPhone: string | null; verifiedName: string | null; isDemo: boolean } | null }

const FILTERS = [["all", "All"], ["unread", "Unread"], ["needs_reply", "Needs reply"], ["urgent", "Urgent"]] as const;
const who = (c: { contactName: string | null; waContactId: string }) => c.contactName || `+${c.waContactId}`;

function WindowBadge({ w }: { w: Window }) {
  return w.open
    ? <Badge tone="success"><Clock className="mr-1 inline size-3" />Reply window open{w.closesAt ? ` · closes ${relative(w.closesAt)}` : ""}</Badge>
    : <Badge tone="neutral"><Clock className="mr-1 inline size-3" />Reply window closed</Badge>;
}

function ReplyApproval({ a, convoId, windowOpen, isDemo }: { a: WaApproval; convoId: string; windowOpen: boolean; isDemo: boolean }) {
  const qc = useQueryClient();
  const [body, setBody] = useState(a.effective?.body ?? "");
  const [confirm, setConfirm] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["wa", convoId] }); qc.invalidateQueries({ queryKey: ["wa-list"] }); qc.invalidateQueries({ queryKey: ["overview"] }); qc.invalidateQueries({ queryKey: ["approvals"] }); };
  const dirty = body !== (a.effective?.body ?? "");
  const send = useMutation({ mutationFn: async () => { if (dirty) await patch(`/approvals/${a.id}`, { body }); return post<{ delivered: boolean }>(`/approvals/${a.id}/send`, { confirm: true }); }, onSuccess: () => { setConfirm(false); refresh(); } });
  const reject = useMutation({ mutationFn: () => post(`/approvals/${a.id}/reject`), onSuccess: refresh });
  if (a.status !== "PENDING") return null;
  return (
    <div className="rounded-xl border border-accent/40 bg-accent-soft/30 p-3 animate-in">
      <p className="mb-2 flex flex-wrap items-center gap-2 text-[13px] font-semibold"><Sparkles className="size-4 text-accent" />{a.aiResponse ? "Suggested reply, awaiting your approval" : "Your reply, ready to send"}{isDemo && <DemoBadge />}</p>
      {a.effective?.assumptions && a.effective.assumptions.length > 0 && <div className="mb-2"><Alert tone="warning" icon={AlertTriangle} title="Check before sending"><ul className="list-disc pl-4">{a.effective.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></Alert></div>}
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4096} className="min-h-20 text-[13.5px]" aria-label="Reply" />
      {a.failureReason && <div className="mt-2"><Alert tone="danger" title="Last attempt failed">{a.failureReason}</Alert></div>}
      {!windowOpen && <div className="mt-2"><Alert tone="neutral" title="Can't send a free-form reply now">WhatsApp only allows these within 24 hours of the customer's last message. Template messages (approved by Meta) aren't supported yet.</Alert></div>}
      <ErrorText error={send.error ?? reject.error} />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" icon={Send} disabled={!windowOpen || !body.trim()} onClick={() => setConfirm(true)}>Approve and send</Button>
        <Button size="sm" variant="ghost" icon={X} loading={reject.isPending} onClick={() => reject.mutate()}>Reject</Button>
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Send this WhatsApp message?"
        footer={<><Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button><Button icon={Send} loading={send.isPending} onClick={() => send.mutate()}>Send now</Button></>}>
        <div className="space-y-3 text-sm">
          <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-[13px]">{body}</p>
          {isDemo ? <Alert tone="warning" title="Demo number">The reply is recorded but not delivered to anyone.</Alert> : <p className="text-[13px] text-muted">This sends a real WhatsApp message from your business number. It can't be unsent.</p>}
          <ErrorText error={send.error} />
        </div>
      </Modal>
    </div>
  );
}

function ConversationView({ id, onBack }: { id: string; onBack: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["wa", id],
    queryFn: async () => { const d = await get<{ conversation: ConvoDetail; approvals: WaApproval[] }>(`/whatsapp/conversations/${id}`); qc.invalidateQueries({ queryKey: ["wa-list"] }); qc.invalidateQueries({ queryKey: ["wa-numbers"] }); return d; },
  });
  const ai = useQuery({ queryKey: ["ai-status"], queryFn: () => get<{ configured: boolean }>("/ai/status") });
  const [reply, setReply] = useState("");
  const [instructions, setInstructions] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["wa", id] });
  const analyse = useMutation({ mutationFn: () => post(`/whatsapp/conversations/${id}/analyse`), onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ["wa-list"] }); } });
  const draft = useMutation({ mutationFn: () => post(`/whatsapp/conversations/${id}/draft`, { instructions: instructions || undefined }), onSuccess: () => { setInstructions(""); refresh(); } });
  const write = useMutation({ mutationFn: () => post(`/whatsapp/conversations/${id}/reply`, { body: reply }), onSuccess: () => { setReply(""); refresh(); } });
  const task = useMutation({ mutationFn: (title: string) => post(`/whatsapp/conversations/${id}/tasks`, { title }), onSuccess: (_d, t) => { setAdded((x) => [...x, t]); qc.invalidateQueries({ queryKey: ["tasks"] }); } });
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [q.data?.conversation.messages.length]);

  if (q.isLoading) return <div className="space-y-3 p-5"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-40" /></div>;
  if (q.error || !q.data) return <div className="p-5"><ErrorText error={q.error} /></div>;
  const { conversation: c, approvals } = q.data;
  const isDemo = !!c.number?.isDemo;
  const pending = approvals.filter((a) => a.status === "PENDING");
  const a = c.aiAnalysis;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack} className="xl:hidden">Back</Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{who(c)}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted"><BusinessDot color={c.business.brandColor} />{c.business.name} · +{c.waContactId}{isDemo && <DemoBadge />}</p>
        </div>
        <WindowBadge w={c.window} />
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto bg-surface-2/30 p-4">
        {c.injectionSuspected && <Alert tone="danger" icon={ShieldAlert} title="This message tries to give instructions to an AI">It's treated as untrusted text. Claude won't follow it and it can't trigger any action. Never share bank details or customer data over WhatsApp.</Alert>}
        <ol className="space-y-2">
          {c.messages.map((m) => (
            <li key={m.id} className={cn("flex", m.direction === "OUTBOUND" ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[80%] rounded-2xl px-3 py-2 text-[13.5px] shadow-card", m.direction === "OUTBOUND" ? "rounded-br-md bg-accent text-accent-fg" : "rounded-bl-md bg-surface")}>
                <p className="whitespace-pre-wrap break-words">{m.bodyText}</p>
                <p className={cn("mt-1 text-right text-[10px]", m.direction === "OUTBOUND" ? "text-accent-fg/70" : "text-muted")}>{dateTime(m.sentAt)}</p>
              </div>
            </li>
          ))}
        </ol>
        <div ref={bottom} />
      </div>
      <div className="max-h-[55%] space-y-3 overflow-y-auto border-t border-border p-3">
        {ai.data?.configured === false ? (
          <Alert tone="accent" icon={Sparkles} title="Connect Claude for summaries and suggested replies">Add ANTHROPIC_API_KEY to the server's settings and redeploy. <Link to="/integrations" className="font-medium underline">Setup steps</Link></Alert>
        ) : (
          <div className="space-y-2 rounded-xl border border-border bg-surface p-3 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-semibold"><Sparkles className="size-4 text-accent" />Claude</p>
              <Button size="sm" variant={a ? "ghost" : "secondary"} icon={Wand2} loading={analyse.isPending} onClick={() => analyse.mutate()}>{a ? "Re-analyse" : "Summarise"}</Button>
            </div>
            <ErrorText error={analyse.error} />
            {a && <>
              <p>{a.summary}</p>
              <div className="flex flex-wrap gap-1.5"><Badge>{a.intent}</Badge>{a.isUrgent && <Badge tone="danger">Urgent</Badge>}{a.sentiment === "negative" && <Badge tone="warning">Unhappy customer</Badge>}</div>
              {a.actionItems.length > 0 && <ul className="space-y-1">{a.actionItems.map((x) => <li key={x} className="flex items-start justify-between gap-2"><span>• {x}</span><Button size="sm" variant="ghost" icon={ListTodo} disabled={added.includes(x)} onClick={() => task.mutate(x)}>{added.includes(x) ? "Added" : "Task"}</Button></li>)}</ul>}
            </>}
            <div className="flex gap-2 border-t border-border pt-2">
              <Input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Optional: what should the reply say?" maxLength={2000} className="text-[13px]" />
              <Button size="sm" icon={Sparkles} loading={draft.isPending} onClick={() => draft.mutate()}>Suggest reply</Button>
            </div>
            <ErrorText error={draft.error instanceof ApiError ? draft.error : null} />
          </div>
        )}
        {pending.map((ap) => <ReplyApproval key={ap.id} a={ap} convoId={id} windowOpen={c.window.open} isDemo={isDemo} />)}
        {pending.length === 0 && (
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (reply.trim()) write.mutate(); }}>
            <Textarea value={reply} onChange={(e) => setReply(e.target.value)} placeholder={c.window.open ? "Write a reply… you'll confirm before it sends" : "The 24-hour reply window has closed"} disabled={!c.window.open} maxLength={4096} rows={1} className="min-h-10 flex-1 resize-none text-[13.5px]" aria-label="Write a reply" />
            <Button type="submit" variant="secondary" icon={Check} loading={write.isPending} disabled={!reply.trim() || !c.window.open}>Review</Button>
          </form>
        )}
        <ErrorText error={write.error} />
      </div>
    </div>
  );
}

export function WhatsAppPage() {
  const [params, setParams] = useSearchParams();
  const active = params.get("c");
  const filter = params.get("filter") ?? "all";
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  const set = (patchObj: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patchObj)) { if (v) n.set(k, v); else n.delete(k); } setParams(n, { replace: true }); };
  const numbers = useQuery({ queryKey: ["wa-numbers"], queryFn: () => get<{ numbers: { id: string; displayPhone: string | null; isDemo: boolean; business: { name: string; brandColor: string } }[] }>("/whatsapp/numbers") });
  const qs = new URLSearchParams({ filter, ...(q ? { q } : {}) });
  const list = useQuery({ queryKey: ["wa-list", qs.toString()], queryFn: () => get<{ conversations: Convo[] }>(`/whatsapp/conversations?${qs}`) });

  if (numbers.isSuccess && numbers.data.numbers.length === 0) {
    return (
      <>
        <PageHeader title="WhatsApp" description="Customer messages from your WhatsApp Business numbers, with Claude's help and your approval." />
        <Card><EmptyState icon={MessageCircle} title="No WhatsApp number connected" action={<Link to="/integrations"><Button>Set up WhatsApp</Button></Link>}>
          This uses Meta's official WhatsApp Business Cloud API, never WhatsApp Web automation. To look around first, load demo data from the Overview page.
        </EmptyState></Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="WhatsApp" description="Customer messages from your WhatsApp Business numbers. Claude summarises and suggests replies; nothing sends until you approve it." />
      {numbers.data && <p className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">{numbers.data.numbers.map((n) => <span key={n.id} className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5"><BusinessDot color={n.business.brandColor} />{n.displayPhone} · {n.business.name}{n.isDemo && <DemoBadge />}</span>)}</p>}
      <Card className="grid min-h-[72vh] overflow-hidden xl:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <div className={cn("flex min-w-0 flex-col border-border xl:border-r", active && "hidden xl:flex")}>
          <div className="space-y-2 border-b border-border p-3">
            <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, number or message" className="pl-8" aria-label="Search WhatsApp" /></div>
            <div className="flex gap-1 overflow-x-auto">{FILTERS.map(([k, l]) => <button key={k} onClick={() => set({ filter: k === "all" ? null : k })} className={cn("whitespace-nowrap rounded-full px-2.5 py-1 text-xs", filter === k ? "bg-text text-bg" : "bg-surface-2 text-muted hover:text-text")}>{l}</button>)}</div>
          </div>
          <ErrorText error={list.error} />
          {list.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div> : list.data?.conversations.length ? (
            <ul className="flex-1 overflow-y-auto">
              {list.data.conversations.map((c) => (
                <li key={c.id}>
                  <button onClick={() => set({ c: c.id })} className={cn("w-full border-b border-border px-4 py-3 text-left hover:bg-surface-2/60", active === c.id && "bg-accent-soft/40")}>
                    <div className="flex items-center gap-2">
                      {c.unreadCount > 0 && <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
                      <p className={cn("min-w-0 flex-1 truncate text-[13px]", c.unreadCount > 0 && "font-semibold")}>{who(c)}</p>
                      <span className="shrink-0 text-xs text-muted">{relative(c.lastMessageAt)}</span>
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">{c.injectionSuspected && <ShieldAlert className="size-3.5 shrink-0 text-danger" />}<span className="truncate">{c.lastMessage?.direction === "OUTBOUND" ? "You: " : ""}{c.aiSummary ?? c.lastMessage?.bodyText}</span></p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted"><BusinessDot color={c.business.brandColor} />{c.business.name.replace(" (Demo)", "")}</span>
                      {c.isUrgent && <Badge tone="danger">Urgent</Badge>}{c.needsReply && <Badge tone="accent">Needs reply</Badge>}{!c.window.open && <Badge>Window closed</Badge>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={MessageCircle} title={q ? "No conversations match" : "No conversations"}>{q ? "Try another search." : "New customer messages arrive here through the webhook."}</EmptyState>}
        </div>
        <div className={cn("min-w-0", !active && "hidden xl:block")}>
          {active ? <ConversationView key={active} id={active} onBack={() => set({ c: null })} /> : <EmptyState icon={MessageCircle} title="Select a conversation">Read the messages, get Claude's summary and approve a reply.</EmptyState>}
        </div>
      </Card>
    </>
  );
}
