import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, Plus, Trash2 } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import type { Business, Priority, Task } from "@/lib/types";
import { relative } from "@/lib/format";
import { Badge, BusinessDot, Button, Card, DemoBadge, EmptyState, ErrorText, Input, PageHeader, Select, Skeleton, cn } from "@/components/ui";

const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const tone = { URGENT: "danger", HIGH: "warning", MEDIUM: "neutral", LOW: "neutral" } as const;

export function TasksPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState({ businessId: "all", status: "open" });
  const [draft, setDraft] = useState({ title: "", businessId: "", priority: "MEDIUM" as Priority, dueAt: "" });
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const writable = businesses.data?.businesses.filter((b) => b.role !== "VIEWER") ?? [];
  const tasks = useQuery({
    queryKey: ["tasks", filter],
    queryFn: () => get<{ tasks: Task[] }>(`/tasks?status=${filter.status}${filter.businessId !== "all" ? `&businessId=${filter.businessId}` : ""}`),
  });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ["tasks"] }); qc.invalidateQueries({ queryKey: ["overview"] }); };
  const create = useMutation({
    mutationFn: () => post(`/businesses/${draft.businessId || writable[0]?.id}/tasks`, { title: draft.title, priority: draft.priority, dueAt: draft.dueAt ? new Date(draft.dueAt).toISOString() : null }),
    onSuccess: () => { setDraft({ ...draft, title: "", dueAt: "" }); invalidate(); },
  });
  const toggle = useMutation({ mutationFn: (t: Task) => patch(`/businesses/${t.businessId}/tasks/${t.id}`, { status: t.status === "DONE" ? "TODO" : "DONE" }), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: (t: Task) => del(`/businesses/${t.businessId}/tasks/${t.id}`), onSuccess: invalidate });

  const submit = (e: FormEvent) => { e.preventDefault(); if (draft.title.trim()) create.mutate(); };

  return (
    <>
      <PageHeader title="Tasks" description="Everything that needs doing, across all your businesses." actions={
        <>
          <Select value={filter.businessId} onChange={(e) => setFilter({ ...filter, businessId: e.target.value })} className="w-auto" aria-label="Business">
            <option value="all">All businesses</option>
            {businesses.data?.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} className="w-auto" aria-label="Status">
            <option value="open">Open</option><option value="done">Completed</option><option value="all">All</option>
          </Select>
        </>
      } />

      {writable.length > 0 ? (
        <Card className="mb-5 p-3">
          <form onSubmit={submit} className="flex flex-col gap-2 md:flex-row">
            <Input placeholder="Add a task…" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={200} className="flex-1" aria-label="Task title" />
            <div className="grid grid-cols-2 gap-2 md:flex">
              <Select value={draft.businessId || writable[0]?.id} onChange={(e) => setDraft({ ...draft, businessId: e.target.value })} className="md:w-44" aria-label="Business">
                {writable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value as Priority })} className="md:w-28" aria-label="Priority">
                {PRIORITIES.map((p) => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}
              </Select>
              <Input type="datetime-local" value={draft.dueAt} onChange={(e) => setDraft({ ...draft, dueAt: e.target.value })} className="col-span-2 md:w-52" aria-label="Due" />
            </div>
            <Button type="submit" icon={Plus} loading={create.isPending} disabled={!draft.title.trim()}>Add</Button>
          </form>
          {create.error && <div className="mt-2"><ErrorText error={create.error} /></div>}
        </Card>
      ) : businesses.data && (
        <Card className="mb-5"><EmptyState icon={CheckCircle2} title="Add a business first" action={<Link to="/businesses?new=1"><Button size="sm">Add a business</Button></Link>}>Tasks belong to a business so they stay in the right workspace.</EmptyState></Card>
      )}

      <ErrorText error={tasks.error ?? toggle.error ?? remove.error} />
      <Card>
        {tasks.isLoading ? <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div> : tasks.data?.tasks.length ? (
          <ul className="divide-y divide-border">
            {tasks.data.tasks.map((t) => {
              const done = t.status === "DONE";
              const overdue = !done && t.dueAt && new Date(t.dueAt) < new Date();
              return (
                <li key={t.id} className="group flex items-center gap-3 px-4 py-3">
                  <button onClick={() => toggle.mutate(t)} className={cn("shrink-0", done ? "text-success" : "text-muted hover:text-success")} aria-label={done ? "Mark as not done" : "Mark as done"}>
                    {done ? <CheckCircle2 className="size-[18px]" /> : <Circle className="size-[18px]" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm", done && "text-muted line-through")}>{t.title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <BusinessDot color={t.business.brandColor} />{t.business.name}{t.business.isDemo && <DemoBadge />}
                      {t.dueAt && <span className={cn(overdue && "text-danger")}>· {overdue ? `Overdue (${relative(t.dueAt)})` : `Due ${relative(t.dueAt)}`}</span>}
                    </p>
                  </div>
                  <Badge tone={tone[t.priority]}>{t.priority.toLowerCase()}</Badge>
                  <button onClick={() => remove.mutate(t)} className="rounded-md p-1.5 text-muted opacity-100 hover:bg-danger-soft hover:text-danger md:opacity-0 md:group-hover:opacity-100" aria-label={`Delete "${t.title}"`}>
                    <Trash2 className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <EmptyState icon={CheckCircle2} title={filter.status === "done" ? "No completed tasks" : "No open tasks"}>Tasks generated from emails and WhatsApp conversations will appear here once those are connected.</EmptyState>}
      </Card>
    </>
  );
}
