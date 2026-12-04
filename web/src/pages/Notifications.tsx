import { Link } from "react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, CheckCheck, Clock, Receipt, Settings2, ShieldAlert } from "lucide-react";
import { api, get, post } from "@/lib/api";
import type { Notification } from "@/lib/types";
import { relative } from "@/lib/format";
import { Button, Card, CardHeader, EmptyState, ErrorText, PageHeader, Skeleton, cn } from "@/components/ui";

// Only types the app actually sends today are listed.
const TYPES: { type: string; label: string; hint: string }[] = [
  { type: "SUSPICIOUS_LOGIN", label: "New sign-ins", hint: "A sign-in from a device or network we haven't seen. Always on." },
  { type: "IMPORTANT_EMAIL", label: "Possible phishing emails", hint: "Emails with strong phishing signals." },
  { type: "URGENT_WHATSAPP", label: "Urgent WhatsApp messages", hint: "Messages that look urgent." },
  { type: "INVOICE_OVERDUE", label: "Overdue invoices and bills", hint: "When something passes its due date." },
  { type: "UNUSUAL_TRANSACTION", label: "Unusual payments", hint: "Much larger than usual for that category." },
  { type: "DEADLINE", label: "Upcoming events", hint: "Reminders before calendar events and deadlines." },
  { type: "INTEGRATION_DISCONNECTED", label: "Disconnected accounts", hint: "When an email or calendar connection needs reconnecting." },
  { type: "SYSTEM", label: "Team changes", hint: "When someone joins one of your businesses." },
];

function PreferencesCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notification-prefs"], queryFn: () => get<{ preferences: { type: string; inApp: boolean; locked: boolean }[] }>("/security/notification-preferences") });
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (p: { type: string; inApp: boolean }) => api("/security/notification-preferences", { method: "PUT", body: { preferences: [p] } }),
    onSuccess: () => { setSaved(true); setTimeout(() => setSaved(false), 2000); qc.invalidateQueries({ queryKey: ["notification-prefs"] }); },
  });
  const pref = (t: string) => q.data?.preferences.find((p) => p.type === t);
  return (
    <Card className="mt-5">
      <CardHeader icon={Settings2} title="What to notify me about" description="In-app notifications, per type. These settings are personal and don't affect your team." action={saved ? <span className="text-xs text-success">Saved</span> : undefined} />
      {q.isLoading ? <div className="px-5 pb-5"><Skeleton className="h-40" /></div> : (
        <ul className="divide-y divide-border border-t border-border">
          {TYPES.map(({ type, label, hint }) => {
            const p = pref(type);
            return (
              <li key={type} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{label}</p><p className="text-xs text-muted">{hint}</p></div>
                <input type="checkbox" role="switch" aria-label={label} className="size-4 accent-[var(--color-accent)]" checked={p?.inApp ?? true} disabled={p?.locked || save.isPending}
                  onChange={(e) => save.mutate({ type, inApp: e.target.checked })} />
              </li>
            );
          })}
        </ul>
      )}
      <div className="px-5 pb-3"><ErrorText error={q.error ?? save.error} /></div>
      <p className="border-t border-border px-5 py-3 text-xs text-muted">Email and push notifications aren't available: the app doesn't send outbound email yet.</p>
    </Card>
  );
}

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
        ) : <EmptyState icon={Bell} title="No notifications">You'll be alerted here about new sign-ins, overdue invoices, unusual spending, urgent messages and upcoming events.</EmptyState>}
      </Card>
      <PreferencesCard />
    </>
  );
}
