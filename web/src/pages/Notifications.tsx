import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, CheckCheck, Clock, Receipt, ShieldAlert } from "lucide-react";
import { get, post } from "@/lib/api";
import type { Notification } from "@/lib/types";
import { relative } from "@/lib/format";
import { Button, Card, EmptyState, ErrorText, PageHeader, Skeleton, cn } from "@/components/ui";

const ICONS: Record<string, typeof Bell> = { SUSPICIOUS_LOGIN: ShieldAlert, INVOICE_OVERDUE: Receipt, UNUSUAL_TRANSACTION: AlertTriangle, UPCOMING_PAYMENT: Clock };

export function NotificationsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => get<{ notifications: Notification[] }>("/security/notifications") });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["notifications"] }); qc.invalidateQueries({ queryKey: ["overview"] }); };
  const read = useMutation({ mutationFn: (id: string) => post(`/security/notifications/${id}/read`), onSuccess: refresh });
  const readAll = useMutation({ mutationFn: () => post("/security/notifications/read-all"), onSuccess: refresh });
  const unread = q.data?.notifications.filter((n) => !n.readAt).length ?? 0;

  return (
    <>
      <PageHeader title="Notifications" description="Alerts about security, money and deadlines." actions={unread > 0 && <Button variant="secondary" icon={CheckCheck} loading={readAll.isPending} onClick={() => readAll.mutate()}>Mark all read</Button>} />
      <ErrorText error={q.error} />
      <Card>
        {q.isLoading ? <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div> : q.data?.notifications.length ? (
          <ul className="divide-y divide-border">
            {q.data.notifications.map((n) => {
              const Icon = ICONS[n.type] ?? Bell;
              return (
                <li key={n.id} className={cn("flex gap-3 px-4 py-3.5", !n.readAt && "bg-accent-soft/40")}>
                  <div className={cn("grid size-8 shrink-0 place-items-center rounded-lg", n.type === "SUSPICIOUS_LOGIN" ? "bg-danger-soft text-danger" : "bg-surface-2 text-muted")}><Icon className="size-4" /></div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{n.title}</p>
                    {n.body && <p className="mt-0.5 text-[13px] text-muted">{n.body}</p>}
                    <p className="mt-1 text-xs text-muted">{relative(n.createdAt)}{n.link && <> · <Link to={n.link} className="hover:underline">Open</Link></>}</p>
                  </div>
                  {!n.readAt && <Button size="sm" variant="ghost" onClick={() => read.mutate(n.id)}>Mark read</Button>}
                </li>
              );
            })}
          </ul>
        ) : <EmptyState icon={Bell} title="No notifications">You'll be alerted here about new sign-ins, overdue invoices, unusual spending and items awaiting your approval.</EmptyState>}
      </Card>
      <p className="mt-4 text-xs text-muted">Per-type notification settings (in-app, email) arrive with Phase 6. The preferences table already exists.</p>
    </>
  );
}
