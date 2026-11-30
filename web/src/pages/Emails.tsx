import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox, Mail, RefreshCw, Search, ShieldAlert, Star, Sparkles } from "lucide-react";
import { get, post } from "@/lib/api";
import type { Approval, EmailAccount, EmailThreadSummary } from "@/lib/types";
import { date, relative } from "@/lib/format";
import { Badge, BusinessDot, Button, Card, DemoBadge, EmptyState, ErrorText, Input, PageHeader, Select, Skeleton, cn } from "@/components/ui";
import { ThreadView } from "@/components/email/ThreadView";
import { ApprovalEditor } from "@/components/email/ApprovalEditor";
import { CategoryBadge, providerLabel } from "@/components/email/badges";

const FOLDERS = [["inbox", "Inbox"], ["sent", "Sent"], ["spam", "Spam"], ["archived", "Archived"], ["all", "All mail"]] as const;
const FILTERS = [["all", "All"], ["unread", "Unread"], ["important", "Important"], ["needs_reply", "Needs reply"], ["phishing", "Suspicious"]] as const;

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function ThreadRow({ t, active, onOpen }: { t: EmailThreadSummary; active: boolean; onOpen: () => void }) {
  const risky = t.injectionSuspected || (t.phishingSignals?.score ?? 0) >= 60 || t.category === "PHISHING_SUSPECTED";
  return (
    <li>
      <button onClick={onOpen} className={cn("w-full border-b border-border px-4 py-3 text-left transition hover:bg-surface-2/60", active && "bg-accent-soft/40")}>
        <div className="flex items-center gap-2">
          {t.isUnread && <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
          <p className={cn("min-w-0 flex-1 truncate text-[13px]", t.isUnread ? "font-semibold" : "text-muted")}>{t.participants}</p>
          {t._count.messages > 1 && <span className="text-xs text-muted">{t._count.messages}</span>}
          <span className="shrink-0 text-xs text-muted" title={new Date(t.lastMessageAt).toLocaleString("en-GB")}>{date(t.lastMessageAt)}</span>
        </div>
        <p className={cn("mt-0.5 flex items-center gap-1.5 truncate text-[13px]", t.isUnread && "font-medium")}>
          {risky && <ShieldAlert className="size-3.5 shrink-0 text-danger" />}
          {t.isImportant && <Star className="size-3.5 shrink-0 fill-warning text-warning" />}
          <span className="truncate">{t.subject}</span>
        </p>
        <p className="mt-0.5 line-clamp-1 text-xs text-muted">{t.aiSummary ?? t.snippet}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted"><BusinessDot color={t.business.brandColor} />{t.emailAccount.address}</span>
          <CategoryBadge category={t.category} />
          {t.needsReply && <Badge tone="accent">Needs reply</Badge>}
        </div>
      </button>
    </li>
  );
}

function ApprovalsList() {
  const q = useQuery({ queryKey: ["approvals", "PENDING"], queryFn: () => get<{ approvals: Approval[] }>("/approvals?status=PENDING") });
  if (q.isLoading) return <div className="space-y-3"><Skeleton className="h-40 rounded-xl" /><Skeleton className="h-40 rounded-xl" /></div>;
  if (q.error) return <ErrorText error={q.error} />;
  const items = (q.data?.approvals ?? []).filter((a) => a.action === "SEND_EMAIL" && a.effective);
  if (!items.length) return <Card><EmptyState icon={Sparkles} title="Nothing waiting for approval">Open an email and ask Claude to draft a reply. Drafts appear here and are never sent until you approve them.</EmptyState></Card>;
  return (
    <div className="space-y-4">
      {items.map((a) => (
        <div key={a.id} className="space-y-2">
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {a.business && <><BusinessDot color={a.business.brandColor} />{a.business.name}</>}
            {a.thread && <> · Re: <Link to={`/emails?thread=${a.thread.id}`} className="font-medium text-text underline-offset-2 hover:underline">{a.thread.subject}</Link></>}
            {a.isUrgent && <Badge tone="danger">Urgent</Badge>}
          </p>
          <ApprovalEditor approval={a} canSend={a.thread?.emailAccount.canSend ?? false} isDemo={a.thread?.emailAccount.provider === "DEMO"} accountAddress={a.thread?.emailAccount.address ?? ""} />
        </div>
      ))}
    </div>
  );
}

export function EmailsPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "approvals" ? "approvals" : "inbox";
  const accountId = params.get("account") ?? "";
  const folder = params.get("folder") ?? "inbox";
  const filter = params.get("filter") ?? "all";
  const threadId = params.get("thread");
  const [search, setSearch] = useState(params.get("q") ?? "");
  const q = useDebounced(search.trim());

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };
  useEffect(() => { if ((params.get("q") ?? "") !== q) set({ q: q || null }); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const accounts = useQuery({ queryKey: ["email-accounts"], queryFn: () => get<{ accounts: EmailAccount[] }>("/email/accounts") });
  const approvals = useQuery({ queryKey: ["approvals", "PENDING"], queryFn: () => get<{ approvals: Approval[] }>("/approvals?status=PENDING") });
  const qs = new URLSearchParams({ folder, filter, ...(accountId ? { accountId } : {}), ...(q ? { q } : {}) });
  const threads = useQuery({ queryKey: ["threads", qs.toString()], queryFn: () => get<{ threads: EmailThreadSummary[] }>(`/email/threads?${qs}`), enabled: tab === "inbox" });
  const sync = useMutation({
    mutationFn: async () => { for (const a of (accounts.data?.accounts ?? []).filter((x) => !accountId || x.id === accountId)) await post(`/email/accounts/${a.id}/sync`); },
    onSettled: () => { qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["email-accounts"] }); },
  });

  const list = accounts.data?.accounts ?? [];
  const pending = approvals.data?.approvals.filter((a) => a.action === "SEND_EMAIL").length ?? 0;
  const totalUnread = list.reduce((n, a) => n + a._count.threads, 0);

  if (accounts.isSuccess && list.length === 0) {
    return (
      <>
        <PageHeader title="Emails" description="Every inbox for every business, in one place." />
        <Card><EmptyState icon={Mail} title="No inboxes connected" action={<Link to="/integrations"><Button>Connect Gmail or Outlook</Button></Link>}>
          Connect an account with read-only access first; sending is a separate permission you can add later. To look around first, load demo data from the Overview page.
        </EmptyState></Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Emails" description="Every inbox for every business, in one place. Claude summarises and drafts; you decide what's sent."
        actions={<Button variant="secondary" icon={RefreshCw} loading={sync.isPending} onClick={() => sync.mutate()} disabled={!list.length}>Sync</Button>} />
      <ErrorText error={accounts.error ?? sync.error} />

      <div className="mb-4 flex gap-1 border-b border-border">
        {([["inbox", "Inbox", totalUnread], ["approvals", "Awaiting approval", pending]] as const).map(([k, label, n]) => (
          <button key={k} onClick={() => set({ tab: k === "inbox" ? null : k, thread: null })} className={cn("-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium", tab === k ? "border-accent text-text" : "border-transparent text-muted hover:text-text")}>
            {label}{n > 0 && <Badge tone={k === "approvals" ? "accent" : "neutral"}>{n}</Badge>}
          </button>
        ))}
      </div>

      {tab === "approvals" ? <ApprovalsList /> : (
        <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
          {/* Accounts and folders */}
          <aside className={cn("space-y-4", threadId && "hidden lg:block")}>
            <div>
              <p className="mb-1.5 px-2 text-xs font-medium uppercase tracking-wide text-muted">Inboxes</p>
              <ul className="space-y-0.5 text-[13px]">
                <li><button onClick={() => set({ account: null, thread: null })} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5", !accountId ? "bg-surface-2 font-medium" : "hover:bg-surface-2/60")}><Inbox className="size-4 text-muted" /><span className="flex-1 text-left">All inboxes</span>{totalUnread > 0 && <span className="text-xs text-muted">{totalUnread}</span>}</button></li>
                {accounts.isLoading && <Skeleton className="h-8" />}
                {list.map((a) => (
                  <li key={a.id}>
                    <button onClick={() => set({ account: a.id, thread: null })} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5", accountId === a.id ? "bg-surface-2 font-medium" : "hover:bg-surface-2/60")} title={`${a.address} · ${providerLabel(a.provider)}`}>
                      <BusinessDot color={a.business.brandColor} />
                      <span className="min-w-0 flex-1 truncate text-left">{a.address}</span>
                      {a._count.threads > 0 && <span className="text-xs text-muted">{a._count.threads}</span>}
                    </button>
                    {(a.syncError || a.integration.status === "NEEDS_REAUTH") && <p className="px-2 pb-1 text-[11px] text-danger">{a.integration.status === "NEEDS_REAUTH" ? <Link to="/integrations" className="underline">Reconnect needed</Link> : "Last sync failed"}</p>}
                  </li>
                ))}
              </ul>
              {list.some((a) => a.provider === "DEMO") && <p className="mt-2 flex items-center gap-1.5 px-2 text-[11px] text-muted"><DemoBadge /> fictional inbox</p>}
            </div>
            <div>
              <p className="mb-1.5 px-2 text-xs font-medium uppercase tracking-wide text-muted">Folders</p>
              <ul className="flex flex-wrap gap-1 text-[13px] lg:block lg:space-y-0.5">
                {FOLDERS.map(([k, label]) => (
                  <li key={k}><button onClick={() => set({ folder: k === "inbox" ? null : k, thread: null })} className={cn("w-full rounded-lg px-2 py-1.5 text-left", folder === k ? "bg-surface-2 font-medium" : "text-muted hover:bg-surface-2/60 hover:text-text")}>{label}</button></li>
                ))}
              </ul>
            </div>
          </aside>

          {/* List and reading pane */}
          <Card className="grid min-h-[70vh] overflow-hidden xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <div className={cn("flex min-w-0 flex-col border-border xl:border-r", threadId && "hidden xl:flex")}>
              <div className="space-y-2 border-b border-border p-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search sender, subject or text" className="pl-8" maxLength={200} aria-label="Search emails" />
                </div>
                <div className="flex gap-1 overflow-x-auto">
                  <Select value={filter} onChange={(e) => set({ filter: e.target.value === "all" ? null : e.target.value, thread: null })} className="w-auto text-[13px] sm:hidden" aria-label="Filter">
                    {FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </Select>
                  <div className="hidden gap-1 sm:flex">
                    {FILTERS.map(([k, l]) => (
                      <button key={k} onClick={() => set({ filter: k === "all" ? null : k, thread: null })} className={cn("whitespace-nowrap rounded-full px-2.5 py-1 text-xs", filter === k ? "bg-text text-bg" : "bg-surface-2 text-muted hover:text-text")}>{l}</button>
                    ))}
                  </div>
                </div>
              </div>
              <ErrorText error={threads.error} />
              {threads.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-16" />)}</div>
                : threads.data?.threads.length ? (
                  <ul className="flex-1 overflow-y-auto">{threads.data.threads.map((t) => <ThreadRow key={t.id} t={t} active={t.id === threadId} onOpen={() => set({ thread: t.id })} />)}</ul>
                ) : <EmptyState icon={Inbox} title={q ? "No emails match your search" : "Nothing here"}>{q ? "Try a different word or clear the filters." : filter !== "all" ? "No emails match this filter." : "New mail appears after the next sync."}</EmptyState>}
              {list.length > 0 && <p className="border-t border-border px-4 py-2 text-[11px] text-muted">Last sync {list.map((a) => a.lastSyncAt).filter(Boolean).sort().reverse()[0] ? relative(list.map((a) => a.lastSyncAt!).filter(Boolean).sort().reverse()[0]) : "never"}. Showing up to 100 threads from the last 30 days.</p>}
            </div>
            <div className={cn("min-w-0", !threadId && "hidden xl:block")}>
              {threadId ? <ThreadView key={threadId} threadId={threadId} onBack={() => set({ thread: null })} />
                : <EmptyState icon={Mail} title="Select an email">Pick a conversation to read it, see Claude's triage and draft a reply.</EmptyState>}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
