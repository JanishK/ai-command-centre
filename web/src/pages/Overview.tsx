import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, Bell, Building2, CalendarDays, CheckCircle2, Circle, Clock, FlaskConical, Mail, MessageCircle, PiggyBank, Plus, Receipt, Wallet,
} from "lucide-react";
import { get, patch, post } from "@/lib/api";
import { date, dateTime, money, moneyShort, monthLabel, relative } from "@/lib/format";
import type { Overview } from "@/lib/types";
import { useMe } from "@/hooks/useAuth";
import { Alert, Badge, BusinessDot, Button, Card, CardHeader, DemoBadge, EmptyState, ErrorText, PageHeader, Select, Skeleton, Stat, cn } from "@/components/ui";
import { BriefingCard } from "@/components/BriefingCard";

const priorityTone = { URGENT: "danger", HIGH: "warning", MEDIUM: "neutral", LOW: "neutral" } as const;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function ChartTooltip({ active, payload, label, currency }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; currency: string | null }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium">{label && /^\d{4}-\d{2}$/.test(label) ? monthLabel(label) : label}</p>
      {payload.map((p) => <p key={p.name} className="flex items-center gap-2 tabular"><span className="size-2 rounded-full" style={{ background: p.color }} />{p.name}: {money(p.value, currency)}</p>)}
    </div>
  );
}

export function OverviewPage() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [businessId, setBusinessId] = useState("all");
  const q = useQuery({ queryKey: ["overview", businessId], queryFn: () => get<Overview>(`/dashboard${businessId === "all" ? "" : `?businessId=${businessId}`}`), refetchInterval: 60_000 });
  const loadDemo = useMutation({ mutationFn: () => post("/demo"), onSuccess: () => qc.invalidateQueries() });
  const toggleTask = useMutation({
    mutationFn: (t: { id: string; businessId: string }) => patch(`/businesses/${t.businessId}/tasks/${t.id}`, { status: "DONE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["overview"] }),
  });

  const d = q.data;
  const cur = d?.currency ?? "GBP";
  const loading = q.isLoading;

  if (d && d.businesses.count === 0 && businessId === "all") {
    return (
      <>
        <PageHeader title={`${greeting()}, ${me?.user?.name.split(" ")[0] ?? ""}`} description="Let's set up your command centre." />
        <Card>
          <EmptyState icon={Building2} title="Add your first business" action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/businesses?new=1"><Button icon={Plus}>Add a business</Button></Link>
              <Button variant="secondary" icon={FlaskConical} loading={loadDemo.isPending} onClick={() => loadDemo.mutate()}>Explore with demo data</Button>
            </div>
          }>
            Each business gets its own isolated workspace. Or load three fictional businesses to explore the dashboard. Demo data is clearly labelled and can be removed in one click.
          </EmptyState>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${me?.user?.name.split(" ")[0] ?? ""}`}
        description={d ? <>Here's what's happening across {d.businesses.count === 1 ? "your business" : `${d.businesses.count} businesses`}. Updated {dateTime(d.generatedAt)}.</> : "Loading your overview…"}
        actions={
          <Select value={businessId} onChange={(e) => setBusinessId(e.target.value)} className="w-auto min-w-48" aria-label="Filter by business">
            <option value="all">All businesses</option>
            {d?.businesses.list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        }
      />
      {q.error && <ErrorText error={q.error} />}
      {d?.containsDemoData && (
        <div className="mb-5"><Alert tone="warning" icon={FlaskConical} title="You're viewing demo data" action={<Link to="/security#demo" className="shrink-0 text-xs font-medium underline">Manage</Link>}>Figures marked Demo come from fictional businesses. They are not real financial records.</Alert></div>
      )}
      {d?.mixedCurrencies && <div className="mb-5"><Alert tone="neutral" title="Businesses use different currencies">Pick a single business to see accurate money totals. Combined totals aren't converted.</Alert></div>}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat loading={loading} label="Businesses" icon={Building2} value={d?.businesses.count ?? 0} sub={<Link to="/businesses" className="hover:underline">Manage</Link>} />
        <Stat loading={loading} label="Revenue this month" icon={ArrowUpRight} value={d?.hasFinancialData ? money(d.finance.monthIncomeMinor, cur) : "—"} sub={d?.hasFinancialData ? "From recorded transactions" : "No transactions yet"} />
        <Stat loading={loading} label="Spend this month" icon={ArrowDownRight} value={d?.hasFinancialData ? money(d.finance.monthExpenseMinor, cur) : "—"} sub={d?.hasFinancialData ? "From recorded transactions" : "No transactions yet"} />
        <Stat loading={loading} label="Net this month" icon={PiggyBank} tone={d && d.finance.monthNetMinor < 0 ? "danger" : "success"} value={d?.hasFinancialData ? money(d.finance.monthNetMinor, cur) : "—"} sub="Income minus spend" />
        <Stat loading={loading} label="Owed to you" icon={Receipt} value={d ? money(d.finance.outstandingReceivableMinor, cur) : "—"} sub={d ? `${d.finance.outstandingReceivableCount} unpaid invoice${d.finance.outstandingReceivableCount === 1 ? "" : "s"}` : ""} />
        <Stat loading={loading} label="Overdue invoices" icon={AlertTriangle} tone={d && d.finance.overdueInvoiceCount > 0 ? "warning" : undefined} value={d?.finance.overdueInvoiceCount ?? 0} sub="Past due date, unpaid" />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          <BriefingCard businessId={businessId} />

          <Card>
            <CardHeader icon={Wallet} title="Cash flow" description="Income and spend over the last six months, from recorded transactions." action={d?.containsDemoData && <DemoBadge />} />
            <div className="h-64 px-2 pb-4">
              {loading ? <Skeleton className="mx-3 h-full" /> : d?.hasFinancialData ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.finance.cashflow} margin={{ left: 8, right: 16, top: 8 }}>
                    <defs>
                      <linearGradient id="inc" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.25} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={(v) => moneyShort(v, cur)} tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip content={<ChartTooltip currency={cur} />} />
                    <Area type="monotone" dataKey="incomeMinor" name="Income" stroke="var(--accent)" strokeWidth={2} fill="url(#inc)" />
                    <Area type="monotone" dataKey="expenseMinor" name="Spend" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 3" fill="transparent" />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState icon={Wallet} title="No financial records yet">Import a bank statement or add transactions on the Finances page. This chart stays empty rather than showing made-up numbers.</EmptyState>
              )}
            </div>
          </Card>

          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader icon={Building2} title="Revenue by business" description="This month" />
              <div className="h-52 px-2 pb-4">
                {loading ? <Skeleton className="mx-3 h-full" /> : d?.hasFinancialData ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={d.finance.revenueByBusiness} layout="vertical" margin={{ left: 8, right: 16 }}>
                      <XAxis type="number" hide />
                      <YAxis type="category" dataKey="name" width={120} tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(n: string) => n.replace(" (Demo)", "")} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip currency={cur} />} cursor={{ fill: "var(--surface-2)" }} />
                      <Bar dataKey="incomeMinor" name="Income" radius={[0, 6, 6, 0]} barSize={18}>
                        {d.finance.revenueByBusiness.map((b) => <Cell key={b.businessId} fill={b.color} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : <EmptyState icon={Building2} title="Nothing recorded this month" />}
              </div>
            </Card>
            <Card>
              <CardHeader icon={Clock} title="Upcoming payments" description="Bills due in the next 14 days" />
              <div className="px-5 pb-4">
                {loading ? <Skeleton className="h-24" /> : d?.finance.upcomingPayments.length ? (
                  <ul className="divide-y divide-border">
                    {d.finance.upcomingPayments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-medium">{p.counterparty}</p>
                          <p className="truncate text-xs text-muted">{p.number} · {p.business.name} {p.business.isDemo && <DemoBadge />}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[13.5px] font-medium tabular">{money(p.amountMinor, p.currency)}</p>
                          <p className="text-xs text-muted">Due {relative(p.dueAt)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <EmptyState icon={Clock} title="No bills due soon" />}
              </div>
            </Card>
          </div>
        </div>

        <div className="min-w-0 space-y-5">
          <Card>
            <CardHeader icon={CheckCircle2} title="Tasks" description={d ? `${d.tasks.dueTodayOrOverdue} due today or overdue` : undefined} action={<Link to="/tasks"><Button size="sm" variant="ghost">View all</Button></Link>} />
            <div className="px-3 pb-3">
              {loading ? <Skeleton className="mx-2 h-32" /> : d?.tasks.open.length ? (
                <ul>
                  {d.tasks.open.map((t) => {
                    const overdue = t.dueAt && new Date(t.dueAt) < new Date();
                    return (
                      <li key={t.id} className="group flex items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-surface-2">
                        <button onClick={() => toggleTask.mutate(t)} className="mt-0.5 text-muted hover:text-success" aria-label={`Mark "${t.title}" done`} disabled={toggleTask.isPending}>
                          <Circle className="size-4" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13.5px] leading-5">{t.title}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <BusinessDot color={t.business.brandColor} />{t.business.name.replace(" (Demo)", "")}
                            {t.business.isDemo && <DemoBadge />}
                            {t.dueAt && <span className={cn(overdue && "text-danger")}>· {overdue ? "Overdue" : `Due ${relative(t.dueAt)}`}</span>}
                          </p>
                        </div>
                        {(t.priority === "HIGH" || t.priority === "URGENT") && <Badge tone={priorityTone[t.priority]}>{t.priority.toLowerCase()}</Badge>}
                      </li>
                    );
                  })}
                </ul>
              ) : <EmptyState icon={CheckCircle2} title="You're all caught up" action={<Link to="/tasks"><Button size="sm" variant="secondary" icon={Plus}>Add a task</Button></Link>} />}
            </div>
          </Card>

          <Card>
            <CardHeader icon={CalendarDays} title="Upcoming meetings" />
            <div className="px-5 pb-4">
              {d?.calendar.upcoming.length ? (
                <ul className="space-y-3">
                  {d.calendar.upcoming.map((e) => (
                    <li key={e.id} className="flex gap-3">
                      <div className="w-11 shrink-0 rounded-lg bg-surface-2 py-1 text-center">
                        <p className="text-[10px] uppercase text-muted">{date(e.startsAt, { month: "short" })}</p>
                        <p className="text-sm font-semibold leading-4">{date(e.startsAt, { day: "numeric" })}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-medium">{e.title}</p>
                        <p className="truncate text-xs text-muted">{date(e.startsAt, { hour: "2-digit", minute: "2-digit" })} · {e.business.name} {e.business.isDemo && <DemoBadge />}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[13px] text-muted">No upcoming events. Add one on the Calendar page or connect a Google or Outlook calendar in Integrations.</p>}
            </div>
          </Card>

          {d?.email.connected && (
            <Card>
              <CardHeader icon={Mail} title="Emails needing attention" description={`${d.email.needsReply} need a reply · ${d.approvals.pending} draft${d.approvals.pending === 1 ? "" : "s"} awaiting approval`}
                action={<Link to="/emails"><Button size="sm" variant="ghost">Open inbox</Button></Link>} />
              <div className="px-3 pb-3">
                {d.email.attention.length ? (
                  <ul>
                    {d.email.attention.map((t) => (
                      <li key={t.id}>
                        <Link to={`/emails?thread=${t.id}`} className="block rounded-lg px-2 py-2 hover:bg-surface-2">
                          <p className={cn("truncate text-[13.5px]", t.isUnread && "font-medium")}>{t.subject}</p>
                          <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">{t.participants} · {relative(t.lastMessageAt)} {t.business.isDemo && <DemoBadge />}</p>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <p className="px-2 text-[13px] text-muted">Nothing urgent in your inboxes.</p>}
                {d.approvals.pending > 0 && <Link to="/emails?tab=approvals" className="mt-1 block px-2 text-xs font-medium text-accent hover:underline">Review {d.approvals.pending} draft{d.approvals.pending === 1 ? "" : "s"} →</Link>}
              </div>
            </Card>
          )}

          <div className="grid grid-cols-2 gap-3">
            <ChannelCard icon={Mail} label="Email" state={d?.email} metric={d?.email.connected ? `${d.email.unread} unread` : undefined} sub={d?.email.connected ? `${d.email.needsReply} need reply` : undefined} />
            <ChannelCard icon={MessageCircle} label="WhatsApp" state={d?.whatsapp} metric={d?.whatsapp.connected ? `${d.whatsapp.pending} unread` : undefined} sub={d?.whatsapp.connected ? `${d.whatsapp.needsReply} need reply` : undefined} />
          </div>

          <Card>
            <CardHeader icon={Bell} title="Notifications" description={d ? `${d.notifications.unread} unread` : undefined} action={<Link to="/notifications"><Button size="sm" variant="ghost">View all</Button></Link>} />
            <div className="px-5 pb-4">
              {d?.notifications.recent.length ? (
                <ul className="space-y-3">
                  {d.notifications.recent.map((n) => (
                    <li key={n.id} className="flex gap-2.5">
                      <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-accent")} />
                      <div className="min-w-0">
                        <p className="text-[13px] leading-5">{n.title}</p>
                        <p className="text-xs text-muted">{relative(n.createdAt)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[13px] text-muted">Nothing new.</p>}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function ChannelCard({ icon: Icon, label, state, metric, sub }: { icon: typeof Mail; label: string; state?: { connected: boolean }; metric?: string; sub?: string }) {
  return (
    <Card className="p-4">
      <Icon className="size-4 text-muted" />
      <p className="mt-2 text-[13px] font-medium">{label}</p>
      {state?.connected ? <><p className="text-lg font-semibold tabular">{metric}</p>{sub && <p className="text-xs text-muted">{sub}</p>}</> : (
        <Link to="/integrations" className="mt-0.5 block text-xs text-muted hover:text-text hover:underline">Not connected · Set up</Link>
      )}
    </Card>
  );
}
