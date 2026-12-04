import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, CalendarClock, ListTodo, Mail, MailOpen, ShieldAlert, Sparkles, Star, Wand2 } from "lucide-react";
import { ApiError, get, patch, post } from "@/lib/api";
import type { Approval, EmailAnalysis, EmailThreadDetail } from "@/lib/types";
import { date, dateTime } from "@/lib/format";
import { Alert, Badge, BusinessDot, Button, DemoBadge, ErrorText, Skeleton, Textarea, cn } from "@/components/ui";
import { ApprovalEditor } from "./ApprovalEditor";
import { CategoryBadge } from "./badges";

const riskTone = { none: "success", low: "neutral", medium: "warning", high: "danger" } as const;

function AiPanel({ thread }: { thread: EmailThreadDetail }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => get<{ configured: boolean }>("/ai/status") });
  const [instructions, setInstructions] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const analyse = useMutation({ mutationFn: () => post<{ analysis: EmailAnalysis }>(`/email/threads/${thread.id}/analyse`), onSuccess: () => { qc.invalidateQueries({ queryKey: ["thread", thread.id] }); qc.invalidateQueries({ queryKey: ["threads"] }); } });
  const draft = useMutation({ mutationFn: () => post(`/email/threads/${thread.id}/draft`, { instructions: instructions || undefined }), onSuccess: () => { setInstructions(""); qc.invalidateQueries({ queryKey: ["thread", thread.id] }); qc.invalidateQueries({ queryKey: ["approvals"] }); } });
  const addTask = useMutation({
    mutationFn: (t: { title: string; dueAt?: string }) => post(`/email/threads/${thread.id}/tasks`, t),
    onSuccess: (_d, t) => { setAdded((a) => [...a, t.title]); qc.invalidateQueries({ queryKey: ["tasks"] }); qc.invalidateQueries({ queryKey: ["overview"] }); },
  });
  const a = thread.aiAnalysis;

  if (status.data && !status.data.configured) {
    return <Alert tone="accent" icon={Sparkles} title="Connect Claude for summaries and draft replies">Add ANTHROPIC_API_KEY to the server's settings and redeploy. <Link to="/integrations" className="font-medium underline">Setup steps</Link></Alert>;
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-[13px] font-semibold"><Sparkles className="size-4 text-accent" />Claude</p>
        <Button size="sm" variant={a ? "ghost" : "secondary"} icon={Wand2} loading={analyse.isPending} onClick={() => analyse.mutate()}>{a ? "Re-analyse" : "Summarise and triage"}</Button>
      </div>
      <ErrorText error={analyse.error} />
      {a && (
        <div className="space-y-3 text-[13px] animate-in">
          <p className="leading-relaxed">{a.summary}</p>
          <div className="flex flex-wrap gap-1.5">
            <CategoryBadge category={a.category} />
            {a.isUrgent && <Badge tone="danger">Urgent</Badge>}
            {a.needsReply && <Badge tone="accent">Needs reply</Badge>}
            {a.isPaymentRequest && <Badge tone="warning">Payment request</Badge>}
            {a.isOpportunity && <Badge tone="success">Opportunity</Badge>}
            <Badge tone={riskTone[a.phishingRisk]}>Phishing risk: {a.phishingRisk}</Badge>
          </div>
          <p className="text-muted"><span className="font-medium text-text">Sender:</span> {a.senderDescription} ({a.senderImportance} importance)</p>
          {a.phishingReasons.length > 0 && <ul className="list-disc pl-4 text-danger">{a.phishingReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          {a.actionItems.length > 0 && (
            <div>
              <p className="mb-1 font-medium">Action items</p>
              <ul className="space-y-1">
                {a.actionItems.map((item) => (
                  <li key={item} className="flex items-start justify-between gap-2">
                    <span>• {item}</span>
                    <Button size="sm" variant="ghost" icon={ListTodo} disabled={added.includes(item)} onClick={() => addTask.mutate({ title: item })}>{added.includes(item) ? "Added" : "Task"}</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.deadlines.length > 0 && (
            <div>
              <p className="mb-1 font-medium">Deadlines</p>
              <ul className="space-y-1">
                {a.deadlines.map((d) => (
                  <li key={d.description} className="flex items-start justify-between gap-2">
                    <span className="flex items-start gap-1.5"><CalendarClock className="mt-0.5 size-3.5 shrink-0 text-muted" />{d.description}{d.date && <strong className="ml-1">{date(d.date, { day: "numeric", month: "short", year: "numeric" })}</strong>}</span>
                    <Button size="sm" variant="ghost" icon={ListTodo} disabled={added.includes(d.description)} onClick={() => addTask.mutate({ title: d.description, dueAt: d.date ? new Date(d.date).toISOString() : undefined })}>{added.includes(d.description) ? "Added" : "Task"}</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted">AI analysis can be wrong. Facts above come from the email; nothing has been sent or changed.</p>
        </div>
      )}
      <div className="border-t border-border pt-3">
        <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Optional: tell Claude what to say, e.g. 'Yes, we can do it for £850, ask for final numbers by Wednesday'" className="min-h-16 text-[13px]" maxLength={2000} />
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="text-xs text-muted">Drafts are saved for your approval. Nothing is sent automatically.</p>
          <Button size="sm" icon={Sparkles} loading={draft.isPending} onClick={() => draft.mutate()}>Draft reply</Button>
        </div>
        <ErrorText error={draft.error instanceof ApiError ? draft.error : null} />
      </div>
    </div>
  );
}

export function ThreadView({ threadId, onBack }: { threadId: string; onBack: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["thread", threadId], queryFn: async () => {
    const d = await get<{ thread: EmailThreadDetail; approvals: Approval[] }>(`/email/threads/${threadId}`);
    // Opening marks the thread read on the server; refresh the list and counts.
    qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["email-accounts"] }); qc.invalidateQueries({ queryKey: ["overview"] });
    return d;
  } });
  const update = useMutation({
    mutationFn: (data: Partial<{ isUnread: boolean; isImportant: boolean; isArchived: boolean }>) => patch(`/email/threads/${threadId}`, data),
    onSuccess: (_d, data) => { qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["thread", threadId] }); if (data.isArchived || data.isUnread) onBack(); },
  });
  if (q.isLoading) return <div className="space-y-3 p-5"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-32" /><Skeleton className="h-48" /></div>;
  if (q.error || !q.data) return <div className="p-5"><ErrorText error={q.error} /></div>;
  const { thread: t, approvals } = q.data;
  const isDemo = t.emailAccount.provider === "DEMO";

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-border px-3 py-2">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack} className="xl:hidden">Back</Button>
        <div className="ml-auto flex items-center gap-0.5">
          <Button size="sm" variant="ghost" icon={Star} onClick={() => update.mutate({ isImportant: !t.isImportant })} className={cn(t.isImportant && "text-warning")} aria-label={t.isImportant ? "Unmark important" : "Mark important"} />
          <Button size="sm" variant="ghost" icon={t.isUnread ? MailOpen : Mail} onClick={() => update.mutate({ isUnread: true })} aria-label="Mark unread" />
          <Button size="sm" variant="ghost" icon={Archive} onClick={() => update.mutate({ isArchived: !t.isArchived })} aria-label={t.isArchived ? "Move to inbox" : "Archive"} />
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-semibold leading-snug tracking-tight">{t.subject}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <BusinessDot color={t.business.brandColor} />{t.business.name} · <span className="rounded bg-surface-2 px-1.5 py-0.5 font-medium text-text">{t.emailAccount.address}</span>
            {isDemo && <DemoBadge />} <CategoryBadge category={t.category} />
          </p>
        </div>
        {t.injectionSuspected && (
          <Alert tone="danger" icon={ShieldAlert} title="This email tries to give instructions to an AI">It's treated as untrusted text. Claude won't follow it, and it can't change permissions or trigger any action. Be cautious about replying.</Alert>
        )}
        {t.phishingSignals && t.phishingSignals.score >= 30 && (
          <Alert tone={t.phishingSignals.score >= 60 ? "danger" : "warning"} icon={ShieldAlert} title={t.phishingSignals.score >= 60 ? "Possible phishing" : "Be careful with this email"}>
            <ul className="list-disc pl-4">{t.phishingSignals.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            <p className="mt-1">Don't click links or change payment details without checking with the sender by phone.</p>
          </Alert>
        )}
        <AiPanel thread={t} />
        {approvals.map((ap) => ap.effective && <ApprovalEditor key={ap.id} approval={ap} canSend={t.emailAccount.canSend} isDemo={isDemo} accountAddress={t.emailAccount.address} />)}
        <ol className="space-y-3">
          {t.messages.map((m) => (
            <li key={m.id} className={cn("rounded-xl border p-4", m.direction === "OUTBOUND" ? "border-border bg-surface-2/50" : "border-border bg-surface")}>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-[13px]"><span className="font-semibold">{m.direction === "OUTBOUND" ? "You" : m.fromName || m.fromAddress}</span>{m.direction === "INBOUND" && m.fromName && <span className="text-muted"> &lt;{m.fromAddress}&gt;</span>}</p>
                <p className="text-xs text-muted">{dateTime(m.sentAt)}</p>
              </div>
              <p className="mb-2 text-xs text-muted break-all">To: {m.toAddresses}{m.ccAddresses ? ` · Cc: ${m.ccAddresses}` : ""}</p>
              {/* Plain text only: email HTML is never rendered. */}
              <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">{m.bodyText}</div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
