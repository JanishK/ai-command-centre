import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, Bot, Check, ChevronLeft, ChevronRight, Download, FileText, Flag, Plus, Receipt, Scale, Search, Sparkles, Tags, Trash2, Wallet,
} from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { date, money, moneyShort, monthLabel } from "@/lib/format";
import type { Business, Category, CategorySuggestion, FinanceReport, Invoice, Transaction } from "@/lib/types";
import {
  Alert, Badge, BusinessDot, Button, Card, CardHeader, DemoBadge, EmptyState, ErrorText, Field, Input, Modal, PageHeader, Select, Skeleton, Stat, Textarea, cn,
} from "@/components/ui";
import { ImportPanel } from "@/components/finance/ImportPanel";

const TABS = [
  { key: "overview", label: "Overview", icon: Scale },
  { key: "transactions", label: "Transactions", icon: Wallet },
  { key: "invoices", label: "Invoices", icon: Receipt },
  { key: "import", label: "Import", icon: Download },
  { key: "categories", label: "Categories", icon: Tags },
] as const;
type Tab = (typeof TABS)[number]["key"];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => iso(new Date());
function presetRange(p: string) {
  const now = new Date();
  const m = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  if (p === "month") return { from: iso(m(0)), to: today() };
  if (p === "3m") return { from: iso(m(-2)), to: today() };
  if (p === "12m") return { from: iso(m(-11)), to: today() };
  if (p === "fy") { // UK tax year from 6 April
    const y = now.getUTCMonth() > 3 || (now.getUTCMonth() === 3 && now.getUTCDate() >= 6) ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    return { from: `${y}-04-06`, to: today() };
  }
  return { from: iso(m(-5)), to: today() };
}

const invalidateFinance = (qc: ReturnType<typeof useQueryClient>) => ["transactions", "finance-report", "invoices", "overview", "categories", "imports"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

export function FinancesPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "overview") as Tab;
  const businessId = params.get("business") ?? "all";
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v === null || v === "" ? next.delete(k) : next.set(k, v);
    setParams(next, { replace: true });
  };
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const list = businesses.data?.businesses ?? [];

  return (
    <>
      <PageHeader title="Finances" description="Income, spending and invoices from your own records and statement imports. This page never pays or moves money." actions={
        tab !== "import" && tab !== "categories" && (
          <Select value={businessId} onChange={(e) => set({ business: e.target.value === "all" ? null : e.target.value, page: null, category: null })} className="w-auto" aria-label="Business">
            <option value="all">All businesses</option>
            {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        )
      } />
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} onClick={() => set({ tab: key === "overview" ? null : key, page: null })} className={cn("-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium", tab === key ? "border-accent text-text" : "border-transparent text-muted hover:text-text")}>
            <Icon className="size-4" />{label}
          </button>
        ))}
      </div>
      {businesses.isLoading ? <Skeleton className="h-64" /> : !list.length ? (
        <Card><EmptyState icon={Wallet} title="Add a business first" action={<Link to="/businesses?new=1"><Button size="sm">Add a business</Button></Link>}>Finances are kept separately for each business.</EmptyState></Card>
      ) : tab === "overview" ? <OverviewTab businessId={businessId} businesses={list} go={(t, extra) => set({ tab: t, ...extra })} />
        : tab === "transactions" ? <TransactionsTab businessId={businessId} businesses={list} params={params} set={set} />
        : tab === "invoices" ? <InvoicesTab businessId={businessId} businesses={list} params={params} set={set} />
        : tab === "import" ? <ImportPanel businesses={list} />
        : <CategoriesTab businesses={list} />}
    </>
  );
}

// ── Overview ────────────────────────────────────────────
function ChartTip({ active, payload, label, currency }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; currency: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium">{label ? monthLabel(label) : ""}</p>
      {payload.map((p) => <p key={p.name} className="flex items-center gap-2 tabular"><span className="size-2 rounded-full" style={{ background: p.color }} />{p.name}: {money(p.value, currency)}</p>)}
    </div>
  );
}

function OverviewTab({ businessId, businesses, go }: { businessId: string; businesses: Business[]; go: (tab: Tab, extra?: Record<string, string>) => void }) {
  const [preset, setPreset] = useState("6m");
  const range = presetRange(preset);
  const report = useQuery({
    queryKey: ["finance-report", businessId, range.from, range.to],
    queryFn: () => get<FinanceReport>(`/finance/report?from=${range.from}&to=${range.to}${businessId !== "all" ? `&businessId=${businessId}` : ""}`),
    placeholderData: keepPreviousData,
  });
  const r = report.data;
  const inScope = businessId === "all" ? businesses : businesses.filter((b) => b.id === businessId);
  const hasDemo = inScope.some((b) => b.isDemo);
  const cur = r?.totals[0]?.currency ?? inScope[0]?.currency ?? "GBP";
  const totals = r?.totals.find((t) => t.currency === cur);
  const sumOf = (rows: FinanceReport["receivable"] | undefined, status?: string) => (rows ?? []).filter((x) => x.currency === cur && (!status || x.status === status)).reduce((s, x) => s + x.total, 0);
  const monthly = (r?.monthly ?? []).filter((m) => m.currency === cur);
  const cats = (r?.byCategory ?? []).filter((c) => c.currency === cur);
  const catMax = Math.max(1, ...cats.map((c) => c.total));
  const empty = r && r.totals.length === 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {[["month", "This month"], ["3m", "3 months"], ["6m", "6 months"], ["12m", "12 months"], ["fy", "Tax year"]].map(([k, l]) => (
          <button key={k} onClick={() => setPreset(k!)} className={cn("rounded-full border px-3 py-1 text-xs font-medium", preset === k ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-text")}>{l}</button>
        ))}
        <span className="text-xs text-muted">{date(range.from, { day: "numeric", month: "short", year: "numeric" })} to {date(range.to, { day: "numeric", month: "short", year: "numeric" })}</span>
        {hasDemo && <DemoBadge />}
      </div>
      <ErrorText error={report.error} />
      {r?.mixedCurrencies && <Alert tone="warning" title="More than one currency">Totals are shown in {cur} only; amounts in other currencies aren't converted. Pick a single business to see its own currency.</Alert>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Income" icon={ArrowUpRight} tone="success" loading={!r} value={money(totals?.income ?? 0, cur)} />
        <Stat label="Spending" icon={ArrowDownRight} loading={!r} value={money(totals?.expense ?? 0, cur)} />
        <Stat label="Net" icon={Scale} tone={(totals?.net ?? 0) < 0 ? "danger" : "success"} loading={!r} value={money(totals?.net ?? 0, cur)} sub={totals ? `${totals.count} transactions` : undefined} />
        <Stat label="Owed to you" icon={Receipt} loading={!r} value={money(sumOf(r?.receivable), cur)} tone={sumOf(r?.receivable, "OVERDUE") ? "warning" : undefined} sub={sumOf(r?.receivable, "OVERDUE") ? `${money(sumOf(r?.receivable, "OVERDUE"), cur)} overdue` : "Unpaid invoices"} />
      </div>

      {r && (r.flaggedCount > 0 || r.uncategorisedCount > 0 || sumOf(r.payable, "OVERDUE") > 0) && (
        <div className="grid gap-3 md:grid-cols-3">
          {r.flaggedCount > 0 && <Alert tone="warning" icon={Flag} title={`${r.flaggedCount} unusual payment${r.flaggedCount === 1 ? "" : "s"} flagged`} action={<Button size="sm" variant="secondary" onClick={() => go("transactions", { flagged: "1" })}>Review</Button>}>Much larger than usual for the category or payee.</Alert>}
          {r.uncategorisedCount > 0 && <Alert icon={Tags} title={`${r.uncategorisedCount} uncategorised expense${r.uncategorisedCount === 1 ? "" : "s"}`} action={<Button size="sm" variant="secondary" onClick={() => go("transactions", { category: "none", type: "EXPENSE" })}>Sort them</Button>}>Categories make reports and tax returns easier.</Alert>}
          {sumOf(r.payable, "OVERDUE") > 0 && <Alert tone="danger" icon={AlertTriangle} title={`${money(sumOf(r.payable, "OVERDUE"), cur)} of bills past due`} action={<Button size="sm" variant="secondary" onClick={() => go("invoices", { direction: "PAYABLE", status: "overdue" })}>View</Button>}>Pay these through your bank, then mark them paid here.</Alert>}
        </div>
      )}

      <Card>
        <CardHeader icon={Wallet} title="Income and spending by month" description="From recorded and imported transactions only." />
        <div className="h-72 px-2 pb-4">
          {!r ? <Skeleton className="mx-3 h-full" /> : empty ? (
            <EmptyState icon={Wallet} title="No transactions in this period" action={<Button size="sm" onClick={() => go("import")}>Import a statement</Button>}>Import a CSV statement from your bank or add transactions by hand.</EmptyState>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthly} margin={{ left: 8, right: 16, top: 8 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => moneyShort(v, cur)} tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} width={56} />
                <Tooltip content={<ChartTip currency={cur} />} cursor={{ fill: "var(--surface-2)" }} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="income" name="Income" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="expense" name="Spending" fill="var(--muted)" fillOpacity={0.55} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon={Tags} title="Spending by category" description="Tax-deductible categories are marked. Check with your accountant before relying on this." />
          <div className="px-5 pb-5">
            {!r ? <Skeleton className="h-40" /> : cats.length ? (
              <ul className="space-y-2.5">
                {cats.slice(0, 10).map((c) => (
                  <li key={c.categoryId ?? "none"}>
                    <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                      <span className="flex min-w-0 items-center gap-1.5 truncate">{c.name}{c.taxDeductible && <Badge tone="success">Deductible</Badge>}</span>
                      <span className="shrink-0 tabular">{money(c.total, cur)} <span className="text-xs text-muted">· {c.count}</span></span>
                    </div>
                    <div className="h-1.5 rounded-full bg-surface-2"><div className={cn("h-full rounded-full", c.categoryId ? "bg-accent" : "bg-warning")} style={{ width: `${(c.total / catMax) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
            ) : <p className="py-6 text-center text-sm text-muted">No spending in this period.</p>}
          </div>
        </Card>
        <Card>
          <CardHeader icon={ArrowDownRight} title="Biggest payees" description="Where the money went in this period." />
          <div className="px-5 pb-5">
            {!r ? <Skeleton className="h-40" /> : r.topPayees.length ? (
              <ul className="divide-y divide-border">
                {r.topPayees.filter((p) => p.currency === cur).map((p) => (
                  <li key={p.counterparty} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 truncate">{p.counterparty}</span>
                    <span className="shrink-0 tabular">{money(p.total, cur)} <span className="text-xs text-muted">· {p.count}</span></span>
                  </li>
                ))}
              </ul>
            ) : <p className="py-6 text-center text-sm text-muted">No payee details in this period. Map a payee column when importing to see this.</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ── Transactions ────────────────────────────────────────
type SetFn = (patch: Record<string, string | null>) => void;

function TransactionsTab({ businessId, businesses, params, set }: { businessId: string; businesses: Business[]; params: URLSearchParams; set: SetFn }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const page = Number(params.get("page") ?? 1);
  const qs = new URLSearchParams();
  if (businessId !== "all") qs.set("businessId", businessId);
  for (const k of ["type", "category", "from", "to", "q", "flagged"]) { const v = params.get(k); if (v) qs.set(k === "category" ? "categoryId" : k, v); }
  qs.set("page", String(page));
  const tx = useQuery({
    queryKey: ["transactions", qs.toString()],
    queryFn: () => get<{ transactions: Transaction[]; total: number; page: number; pageSize: number; sums: { type: string; currency: string; total: number }[] }>(`/finance/transactions?${qs}`),
    placeholderData: keepPreviousData,
  });
  const single = businessId !== "all" ? businesses.find((b) => b.id === businessId) : undefined;
  const categories = useQuery({ queryKey: ["categories", businessId], queryFn: () => get<{ categories: Category[] }>(`/businesses/${businessId}/categories`), enabled: !!single });
  const writable = businesses.filter((b) => b.role !== "VIEWER");
  const exportQs = new URLSearchParams(qs); exportQs.delete("page");
  const d = tx.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;
  const sum = (type: string) => d?.sums.filter((s) => s.type === type) ?? [];

  return (
    <div className="space-y-4">
      <Card className="p-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <form onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() || null, page: null }); }} className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search description, payee or notes" className="pl-9" aria-label="Search transactions" />
          </form>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Select value={params.get("type") ?? ""} onChange={(e) => set({ type: e.target.value || null, page: null })} className="sm:w-32" aria-label="Type">
              <option value="">In and out</option><option value="INCOME">Money in</option><option value="EXPENSE">Money out</option>
            </Select>
            {single && (
              <Select value={params.get("category") ?? ""} onChange={(e) => set({ category: e.target.value || null, page: null })} className="sm:w-40" aria-label="Category">
                <option value="">All categories</option><option value="none">Uncategorised</option>
                {categories.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
            <Input type="date" value={params.get("from") ?? ""} onChange={(e) => set({ from: e.target.value || null, page: null })} className="sm:w-40" aria-label="From" />
            <Input type="date" value={params.get("to") ?? ""} onChange={(e) => set({ to: e.target.value || null, page: null })} className="sm:w-40" aria-label="To" />
            <label className="flex items-center gap-2 px-1 text-sm"><input type="checkbox" checked={params.get("flagged") === "1"} onChange={(e) => set({ flagged: e.target.checked ? "1" : null, page: null })} className="size-4 accent-[var(--accent)]" />Flagged only</label>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {writable.length > 0 && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Add transaction</Button>}
          {single && single.role !== "VIEWER" && <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => setSuggesting(true)}>Suggest categories with Claude</Button>}
          <a href={`/api/finance/transactions/export?${exportQs}`} className="ml-auto"><Button size="sm" variant="ghost" icon={Download}>Export CSV</Button></a>
        </div>
      </Card>

      <ErrorText error={tx.error} />
      <Card>
        {tx.isLoading ? <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div> : d?.transactions.length ? (
          <>
            <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border px-4 py-2.5 text-xs text-muted">
              <span>{d.total} transaction{d.total === 1 ? "" : "s"}</span>
              {sum("INCOME").map((s) => <span key={`i${s.currency}`}>In: <span className="tabular text-success">{money(s.total, s.currency)}</span></span>)}
              {sum("EXPENSE").map((s) => <span key={`e${s.currency}`}>Out: <span className="tabular text-text">{money(s.total, s.currency)}</span></span>)}
            </div>
            <ul className="divide-y divide-border">
              {d.transactions.map((t) => (
                <li key={t.id}>
                  <button onClick={() => setEditing(t)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
                    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", t.type === "INCOME" ? "bg-success-soft text-success" : "bg-surface-2 text-muted")}>
                      {t.type === "INCOME" ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate text-sm font-medium">{t.flagged && <Flag className="size-3.5 shrink-0 text-warning" aria-label="Flagged" />}{t.description}</p>
                      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                        <span>{date(t.occurredAt, { day: "numeric", month: "short", year: "numeric" })}</span>
                        {businessId === "all" && <span className="flex items-center gap-1"><BusinessDot color={t.business.brandColor} />{t.business.name}</span>}
                        {t.category ? <span>{t.category.name}</span> : t.type === "EXPENSE" && <span className="text-warning">Uncategorised</span>}
                        {t.source === "CSV_IMPORT" && <span>Imported</span>}
                        {t.business.isDemo && <span>Demo</span>}
                      </p>
                    </div>
                    <span className={cn("shrink-0 text-sm tabular font-medium", t.type === "INCOME" && "text-success")}>{t.type === "INCOME" ? "+" : "−"}{money(t.amountMinor, t.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {pages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-2 text-sm">
                <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Newer</Button>
                <span className="text-xs text-muted">Page {page} of {pages}</span>
                <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Older <ChevronRight className="size-4" /></Button>
              </div>
            )}
          </>
        ) : (
          <EmptyState icon={Wallet} title={qs.toString() === "page=1" ? "No transactions yet" : "No transactions match"} action={<Button size="sm" variant="secondary" onClick={() => set({ tab: "import" })}>Import a statement</Button>}>
            Import a CSV from your bank or add transactions by hand.
          </EmptyState>
        )}
      </Card>

      {adding && <TransactionModal businesses={writable} defaultBusinessId={single?.role !== "VIEWER" ? single?.id : undefined} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); invalidateFinance(qc); }} />}
      {editing && <TransactionModal businesses={businesses} existing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); invalidateFinance(qc); }} />}
      {suggesting && single && <SuggestModal business={single} onClose={() => setSuggesting(false)} onApplied={() => { setSuggesting(false); invalidateFinance(qc); }} />}
    </div>
  );
}

function TransactionModal({ businesses, existing, defaultBusinessId, onClose, onSaved }: { businesses: Business[]; existing?: Transaction; defaultBusinessId?: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    businessId: existing?.businessId ?? defaultBusinessId ?? businesses[0]?.id ?? "",
    type: existing?.type ?? "EXPENSE", amount: existing ? (existing.amountMinor / 100).toFixed(2) : "", description: existing?.description ?? "",
    counterparty: existing?.counterparty ?? "", occurredAt: existing ? existing.occurredAt.slice(0, 10) : today(), categoryId: existing?.categoryId ?? "", notes: existing?.notes ?? "",
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const biz = businesses.find((b) => b.id === f.businessId);
  const readOnly = biz?.role === "VIEWER";
  const locked = !!existing && existing.source !== "MANUAL";
  const categories = useQuery({ queryKey: ["categories", f.businessId], queryFn: () => get<{ categories: Category[] }>(`/businesses/${f.businessId}/categories`), enabled: !!f.businessId });
  const save = useMutation({
    mutationFn: () => {
      const base = { description: f.description, counterparty: f.counterparty, categoryId: f.categoryId || null, notes: f.notes };
      if (!existing) return post(`/businesses/${f.businessId}/transactions`, { ...base, type: f.type, amount: f.amount, occurredAt: f.occurredAt });
      return patch(`/businesses/${f.businessId}/transactions/${existing.id}`, locked ? base : { ...base, type: f.type, amount: f.amount, occurredAt: f.occurredAt });
    },
    onSuccess: onSaved,
  });
  const clearFlag = useMutation({ mutationFn: () => patch(`/businesses/${f.businessId}/transactions/${existing!.id}`, { flagged: false }), onSuccess: onSaved });
  const remove = useMutation({ mutationFn: () => del(`/businesses/${f.businessId}/transactions/${existing!.id}`), onSuccess: onSaved });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };

  return (
    <Modal open onClose={onClose} title={existing ? "Transaction" : "Add a transaction"} footer={readOnly ? <Button variant="secondary" onClick={onClose}>Close</Button> : (
      <>
        {existing && <Button variant="ghost" icon={Trash2} className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="tx-form" loading={save.isPending}>{existing ? "Save" : "Add"}</Button>
      </>
    )}>
      <form id="tx-form" onSubmit={submit} className="space-y-3">
        {existing?.flagged && (
          <Alert tone="warning" icon={Flag} title="Flagged as unusual" action={!readOnly && <Button size="sm" variant="secondary" icon={Check} loading={clearFlag.isPending} onClick={() => clearFlag.mutate()}>It's fine</Button>}>{existing.flagReason}</Alert>
        )}
        {existing?.business.isDemo && <Alert tone="warning">Demo data: this transaction is fictional.</Alert>}
        {!existing && businesses.length > 1 && (
          <Field label="Business"><Select value={f.businessId} onChange={(e) => setF({ ...f, businessId: e.target.value, categoryId: "" })}>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        )}
        {locked && <p className="text-xs text-muted">{existing?.source === "CSV_IMPORT" ? "Imported from a statement" : "Demo record"}: the date, amount and direction stay as they were.</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Direction">
            <Select value={f.type} disabled={locked || readOnly} onChange={(e) => setF({ ...f, type: e.target.value as Transaction["type"] })}><option value="EXPENSE">Money out</option><option value="INCOME">Money in</option></Select>
          </Field>
          <Field label={`Amount (${biz?.currency ?? "GBP"})`}>
            <Input inputMode="decimal" required value={f.amount} disabled={locked || readOnly} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="0.00" />
          </Field>
        </div>
        <Field label="Description"><Input required maxLength={300} value={f.description} disabled={readOnly} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Payee or payer"><Input maxLength={200} value={f.counterparty} disabled={readOnly} onChange={(e) => setF({ ...f, counterparty: e.target.value })} /></Field>
          <Field label="Date"><Input type="date" required value={f.occurredAt} disabled={locked || readOnly} onChange={(e) => setF({ ...f, occurredAt: e.target.value })} /></Field>
        </div>
        <Field label="Category" hint={!categories.data?.categories.length ? "Add categories on the Categories tab." : undefined}>
          <Select value={f.categoryId} disabled={readOnly} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            <option value="">Uncategorised</option>
            {categories.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Notes"><Textarea rows={2} maxLength={2000} value={f.notes} disabled={readOnly} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorText error={save.error ?? remove.error ?? clearFlag.error} />
        {confirmDelete && (
          <Alert tone="danger" title="Delete this transaction?" action={<Button size="sm" variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>Delete</Button>}>
            It's removed from reports. The deletion is recorded in the audit log.
          </Alert>
        )}
      </form>
    </Modal>
  );
}

function SuggestModal({ business, onClose, onApplied }: { business: Business; onClose: () => void; onApplied: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const suggest = useQuery({
    queryKey: ["suggest-categories", business.id],
    queryFn: async () => {
      const r = await post<{ suggestions: CategorySuggestion[] }>(`/businesses/${business.id}/transactions/suggest-categories`);
      setPicked(new Set(r.suggestions.filter((s) => s.confidence !== "low").map((s) => s.transactionId)));
      return r;
    },
    retry: false, staleTime: Infinity, gcTime: 0,
  });
  const apply = useMutation({
    mutationFn: () => post(`/businesses/${business.id}/transactions/categorise`, { assignments: suggest.data!.suggestions.filter((s) => picked.has(s.transactionId)).map((s) => ({ id: s.transactionId, categoryId: s.categoryId })) }),
    onSuccess: onApplied,
  });
  const list = suggest.data?.suggestions ?? [];
  return (
    <Modal open onClose={onClose} size="lg" title="Suggested categories" footer={
      <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={Check} disabled={!picked.size} loading={apply.isPending} onClick={() => apply.mutate()}>Apply {picked.size} selected</Button></>
    }>
      <p className="mb-3 flex items-center gap-1.5 text-sm text-muted"><Bot className="size-4" />Claude suggests categories from your own list for up to 60 uncategorised expenses. Nothing changes until you apply.</p>
      {suggest.isLoading ? <Skeleton className="h-40" /> : suggest.error ? <ErrorText error={suggest.error} /> : list.length ? (
        <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {list.map((s) => (
            <li key={s.transactionId}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-surface-2">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={picked.has(s.transactionId)} onChange={(e) => { const n = new Set(picked); e.target.checked ? n.add(s.transactionId) : n.delete(s.transactionId); setPicked(n); }} />
                <span className="min-w-0 flex-1 truncate">{s.description}</span>
                <span className="shrink-0 tabular text-muted">{money(s.amountMinor, s.currency)}</span>
                <Badge tone={s.confidence === "high" ? "success" : s.confidence === "medium" ? "accent" : "neutral"}>{s.categoryName}</Badge>
              </label>
            </li>
          ))}
        </ul>
      ) : <p className="py-6 text-center text-sm text-muted">Nothing to suggest. Either every expense already has a category, or none of your categories fit.</p>}
      <ErrorText error={apply.error} />
    </Modal>
  );
}

// ── Invoices ────────────────────────────────────────────
const statusTone = { DRAFT: "neutral", SENT: "accent", PAID: "success", OVERDUE: "danger", VOID: "neutral" } as const;
const statusLabel = { DRAFT: "Draft", SENT: "Unpaid", PAID: "Paid", OVERDUE: "Overdue", VOID: "Void" } as const;

function InvoicesTab({ businessId, businesses, params, set }: { businessId: string; businesses: Business[]; params: URLSearchParams; set: SetFn }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [deleting, setDeleting] = useState<Invoice | null>(null);
  const direction = params.get("direction") ?? "";
  const status = params.get("status") ?? "open";
  const qs = new URLSearchParams({ status });
  if (businessId !== "all") qs.set("businessId", businessId);
  if (direction) qs.set("direction", direction);
  const inv = useQuery({ queryKey: ["invoices", qs.toString()], queryFn: () => get<{ invoices: Invoice[]; totals: { direction: string; status: string; currency: string; total: number; count: number }[] }>(`/finance/invoices?${qs}`), placeholderData: keepPreviousData });
  const roleOf = (id: string) => businesses.find((b) => b.id === id)?.role ?? "VIEWER";
  const change = useMutation({ mutationFn: ({ i, status }: { i: Invoice; status: string }) => patch(`/businesses/${i.businessId}/invoices/${i.id}`, { status }), onSuccess: () => invalidateFinance(qc) });
  const remove = useMutation({ mutationFn: (i: Invoice) => del(`/businesses/${i.businessId}/invoices/${i.id}`), onSuccess: () => { setDeleting(null); invalidateFinance(qc); } });
  const writable = businesses.filter((b) => b.role !== "VIEWER");
  const tot = (dir: string) => {
    const rows = inv.data?.totals.filter((t) => t.direction === dir) ?? [];
    const byCur = new Map<string, number>();
    rows.forEach((r) => byCur.set(r.currency, (byCur.get(r.currency) ?? 0) + r.total));
    return [...byCur].map(([c, v]) => money(v, c)).join(" + ") || money(0, businesses[0]?.currency);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Owed to you" icon={ArrowUpRight} loading={!inv.data} value={tot("RECEIVABLE")} sub="Unpaid invoices you issued" />
        <Stat label="You owe" icon={ArrowDownRight} loading={!inv.data} value={tot("PAYABLE")} sub="Unpaid supplier bills" />
      </div>
      <Card className="p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select value={direction} onChange={(e) => set({ direction: e.target.value || null })} className="sm:w-56" aria-label="Direction">
            <option value="">Invoices and bills</option><option value="RECEIVABLE">Invoices you issued</option><option value="PAYABLE">Bills from suppliers</option>
          </Select>
          <Select value={status} onChange={(e) => set({ status: e.target.value === "open" ? null : e.target.value })} className="sm:w-40" aria-label="Status">
            <option value="open">Unpaid</option><option value="overdue">Overdue</option><option value="paid">Paid</option><option value="draft">Drafts</option><option value="void">Void</option><option value="all">All</option>
          </Select>
          {writable.length > 0 && <Button size="sm" icon={Plus} className="sm:ml-auto" onClick={() => setAdding(true)}>Add invoice or bill</Button>}
        </div>
      </Card>
      <ErrorText error={inv.error ?? change.error} />
      <Card>
        {inv.isLoading ? <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div> : inv.data?.invoices.length ? (
          <ul className="divide-y divide-border">
            {inv.data.invoices.map((i) => {
              const role = roleOf(i.businessId);
              const open = i.status === "SENT" || i.status === "OVERDUE";
              return (
                <li key={i.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      <span>{i.counterparty}</span><Badge tone={statusTone[i.status]}>{statusLabel[i.status]}</Badge>
                      <Badge>{i.direction === "RECEIVABLE" ? "Invoice" : "Bill"} {i.number}</Badge>{i.business.isDemo && <DemoBadge />}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      {businessId === "all" && <span className="flex items-center gap-1"><BusinessDot color={i.business.brandColor} />{i.business.name}</span>}
                      <span>Issued {date(i.issuedAt, { day: "numeric", month: "short", year: "numeric" })}</span>
                      <span className={cn(i.status === "OVERDUE" && "font-medium text-danger")}>{i.status === "PAID" && i.paidAt ? `Paid ${date(i.paidAt, { day: "numeric", month: "short", year: "numeric" })}` : `Due ${date(i.dueAt, { day: "numeric", month: "short", year: "numeric" })}`}</span>
                    </p>
                  </div>
                  <span className="text-sm font-semibold tabular sm:w-28 sm:text-right">{money(i.amountMinor, i.currency)}</span>
                  {role !== "VIEWER" && (
                    <div className="flex gap-1">
                      {open && <Button size="sm" variant="secondary" icon={Check} onClick={() => setPaying(i)}>Mark paid</Button>}
                      {i.status === "DRAFT" && <Button size="sm" variant="secondary" onClick={() => change.mutate({ i, status: "SENT" })}>Mark sent</Button>}
                      {i.status === "PAID" && <Button size="sm" variant="ghost" onClick={() => change.mutate({ i, status: "SENT" })}>Mark unpaid</Button>}
                      {(open || i.status === "DRAFT") && <Button size="sm" variant="ghost" onClick={() => change.mutate({ i, status: "VOID" })}>Void</Button>}
                      {(role === "ADMIN" || role === "OWNER") && <Button size="sm" variant="ghost" icon={Trash2} aria-label="Delete" onClick={() => setDeleting(i)} />}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <EmptyState icon={FileText} title="No invoices here">Add invoices you've issued and bills from suppliers to track what's owed and get overdue reminders.</EmptyState>}
      </Card>

      {adding && <InvoiceModal businesses={writable} defaultBusinessId={businessId !== "all" ? businessId : undefined} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); invalidateFinance(qc); }} />}
      {paying && <PaidModal invoice={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); invalidateFinance(qc); }} />}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete this record?" footer={<><Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>Delete</Button></>}>
        <p className="text-sm">{deleting?.direction === "RECEIVABLE" ? "Invoice" : "Bill"} {deleting?.number} for {deleting && money(deleting.amountMinor, deleting.currency)} will be deleted. If it was issued by mistake, voiding keeps a record instead.</p>
        <ErrorText error={remove.error} />
      </Modal>
    </div>
  );
}

function InvoiceModal({ businesses, defaultBusinessId, onClose, onSaved }: { businesses: Business[]; defaultBusinessId?: string; onClose: () => void; onSaved: () => void }) {
  const in30 = iso(new Date(Date.now() + 30 * 86_400_000));
  const [f, setF] = useState({ businessId: businesses.some((b) => b.id === defaultBusinessId) ? defaultBusinessId! : businesses[0]?.id ?? "", direction: "RECEIVABLE", number: "", counterparty: "", amount: "", issuedAt: today(), dueAt: in30, status: "SENT", notes: "" });
  const biz = businesses.find((b) => b.id === f.businessId);
  const save = useMutation({ mutationFn: () => post(`/businesses/${f.businessId}/invoices`, f), onSuccess: onSaved });
  return (
    <Modal open onClose={onClose} title="Add an invoice or bill" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="inv-form" loading={save.isPending}>Add</Button></>}>
      <form id="inv-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
        <p className="text-xs text-muted">This records the invoice for tracking. It isn't sent to anyone and nothing is paid from here.</p>
        {businesses.length > 1 && <Field label="Business"><Select value={f.businessId} onChange={(e) => setF({ ...f, businessId: e.target.value })}>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type"><Select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="RECEIVABLE">Invoice I issued</option><option value="PAYABLE">Bill from a supplier</option></Select></Field>
          <Field label="Number"><Input required maxLength={50} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} placeholder="INV-001" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={f.direction === "RECEIVABLE" ? "Customer" : "Supplier"}><Input required maxLength={200} value={f.counterparty} onChange={(e) => setF({ ...f, counterparty: e.target.value })} /></Field>
          <Field label={`Amount (${biz?.currency ?? "GBP"})`}><Input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="0.00" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Issued"><Input type="date" required value={f.issuedAt} onChange={(e) => setF({ ...f, issuedAt: e.target.value })} /></Field>
          <Field label="Due"><Input type="date" required value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
        </div>
        {f.direction === "RECEIVABLE" && <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="SENT">Sent to the customer</option><option value="DRAFT">Draft</option></Select></Field>}
        <Field label="Notes"><Textarea rows={2} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorText error={save.error} />
      </form>
    </Modal>
  );
}

function PaidModal({ invoice, onClose, onSaved }: { invoice: Invoice; onClose: () => void; onSaved: () => void }) {
  const [paidAt, setPaidAt] = useState(today());
  const [record, setRecord] = useState(true);
  const save = useMutation({ mutationFn: () => patch(`/businesses/${invoice.businessId}/invoices/${invoice.id}`, { status: "PAID", paidAt, recordTransaction: record }), onSuccess: onSaved });
  return (
    <Modal open onClose={onClose} title={`Mark ${invoice.number} as paid`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={Check} loading={save.isPending} onClick={() => save.mutate()}>Mark paid</Button></>}>
      <div className="space-y-3">
        <p className="text-sm">{invoice.direction === "RECEIVABLE" ? `Record that ${invoice.counterparty} has paid you` : `Record that you've paid ${invoice.counterparty}`} {money(invoice.amountMinor, invoice.currency)}. This only updates your records; no money is moved.</p>
        <Field label="Date paid"><Input type="date" value={paidAt} max={today()} onChange={(e) => setPaidAt(e.target.value)} /></Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" />
          <span>Also add it as a transaction<span className="block text-xs text-muted">Leave this off if the payment will arrive in a statement import, so it isn't counted twice.</span></span>
        </label>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

// ── Categories ──────────────────────────────────────────
function CategoriesTab({ businesses }: { businesses: Business[] }) {
  const qc = useQueryClient();
  const [businessId, setBusinessId] = useState(businesses[0]!.id);
  const [name, setName] = useState("");
  const [deductible, setDeductible] = useState(true);
  const biz = businesses.find((b) => b.id === businessId)!;
  const canEdit = biz.role !== "VIEWER";
  const cats = useQuery({ queryKey: ["categories", businessId], queryFn: () => get<{ categories: Category[] }>(`/businesses/${businessId}/categories`) });
  const inv = () => { qc.invalidateQueries({ queryKey: ["categories"] }); qc.invalidateQueries({ queryKey: ["finance-report"] }); qc.invalidateQueries({ queryKey: ["transactions"] }); };
  const add = useMutation({ mutationFn: () => post(`/businesses/${businessId}/categories`, { name, taxDeductible: deductible }), onSuccess: () => { setName(""); inv(); } });
  const update = useMutation({ mutationFn: ({ c, data }: { c: Category; data: Partial<Category> }) => patch(`/businesses/${businessId}/categories/${c.id}`, data), onSuccess: inv });
  const remove = useMutation({ mutationFn: (c: Category) => del(`/businesses/${businessId}/categories/${c.id}`), onSuccess: inv });

  return (
    <Card>
      <CardHeader icon={Tags} title="Expense categories" description="Each business has its own list. Deleting a category leaves its transactions uncategorised." action={
        <Select value={businessId} onChange={(e) => setBusinessId(e.target.value)} className="w-auto" aria-label="Business">{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
      } />
      <div className="px-5 pb-5">
        {canEdit && (
          <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(); }} className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="New category, e.g. Stock, Rent, Fuel" className="flex-1" aria-label="Category name" />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={deductible} onChange={(e) => setDeductible(e.target.checked)} className="size-4 accent-[var(--accent)]" />Usually tax-deductible</label>
            <Button type="submit" icon={Plus} loading={add.isPending} disabled={!name.trim()}>Add</Button>
          </form>
        )}
        <ErrorText error={add.error ?? update.error ?? remove.error} />
        {cats.isLoading ? <Skeleton className="h-32" /> : cats.data?.categories.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {cats.data.categories.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                <span className="text-xs text-muted">{c._count.transactions} transaction{c._count.transactions === 1 ? "" : "s"}</span>
                <label className="flex items-center gap-1.5 text-xs">
                  <input type="checkbox" disabled={!canEdit} checked={c.taxDeductible} onChange={(e) => update.mutate({ c, data: { taxDeductible: e.target.checked } })} className="size-3.5 accent-[var(--accent)]" />Deductible
                </label>
                {canEdit && <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Delete ${c.name}`} onClick={() => remove.mutate(c)} />}
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-muted">No categories yet. Add a few to start sorting your spending.</p>}
      </div>
    </Card>
  );
}
