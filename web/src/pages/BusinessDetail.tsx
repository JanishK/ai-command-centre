import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Trash2 } from "lucide-react";
import { del, get, patch } from "@/lib/api";
import type { Business } from "@/lib/types";
import { money, date } from "@/lib/format";
import { Alert, BusinessAvatar, Button, Card, CardHeader, DemoBadge, ErrorText, Field, Input, Modal, Skeleton, Stat } from "@/components/ui";
import { BusinessForm, type BusinessInput } from "@/components/BusinessForm";
import { TeamCard, type Member } from "@/components/TeamCard";
import { ShortsFactoryPanel } from "@/components/ShortsFactoryPanel";
import { StorePanel } from "@/components/StorePanel";

interface Detail {
  business: Business;
  members: Member[];
  stats: { openTasks: number; outstandingInvoices: number; outstandingMinor: number };
}

export function BusinessDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [saved, setSaved] = useState(false);
  const q = useQuery({ queryKey: ["business", id], queryFn: () => get<Detail>(`/businesses/${id}`) });
  const update = useMutation({
    mutationFn: (v: BusinessInput) => patch<{ business: Business }>(`/businesses/${id}`, v),
    onSuccess: () => { qc.invalidateQueries(); setSaved(true); setTimeout(() => setSaved(false), 3000); },
  });
  const remove = useMutation({
    mutationFn: () => del(`/businesses/${id}`, { confirmName }),
    onSuccess: () => { qc.invalidateQueries(); navigate("/businesses"); },
  });

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-96" /></div>;
  if (q.error || !q.data) return <><Link to="/businesses" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-text"><ArrowLeft className="size-4" />Businesses</Link><ErrorText error={q.error} /></>;
  const { business: b, members, stats } = q.data;
  const canEdit = b.role === "OWNER" || b.role === "ADMIN";

  return (
    <>
      <Link to="/businesses" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-text"><ArrowLeft className="size-4" />Businesses</Link>
      <div className="mb-6 flex items-center gap-4">
        <BusinessAvatar name={b.name} color={b.brandColor} size={48} />
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">{b.name} {b.isDemo && <DemoBadge />}</h1>
          <p className="text-sm text-muted">Your role: {b.role.toLowerCase()} · Created {date(b.createdAt, { day: "numeric", month: "short", year: "numeric" })}</p>
        </div>
      </div>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Open tasks" value={stats.openTasks} />
        <Stat label="Unpaid invoices" value={stats.outstandingInvoices} />
        <Stat label="Owed to this business" value={money(stats.outstandingMinor, b.currency)} />
      </div>
      <div className="mb-5"><ShortsFactoryPanel businessId={b.id} role={b.role} /></div>
      <div className="mb-5"><StorePanel businessId={b.id} role={b.role} currency={b.currency} industry={b.industry} /></div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Business profile" description={canEdit ? "Changes are saved to the audit log." : "You have read-only access."} />
          <div className="px-5 pb-5">
            {saved && <div className="mb-4"><Alert tone="success" title="Saved" /></div>}
            <BusinessForm key={b.updatedAt} initial={b} readOnly={!canEdit} submitLabel="Save changes" onSubmit={(v) => update.mutate(v)} submitting={update.isPending} error={update.error} />
          </div>
        </Card>
        <div className="space-y-5">
          <TeamCard businessId={b.id} businessName={b.name} myRole={b.role} members={members} />
          <Card>
            <CardHeader title="In this workspace" />
            <ul className="space-y-1.5 px-5 pb-4 text-[13px]">
              <li><Link className="text-accent hover:underline" to={`/finances?business=${b.id}`}>Finances: transactions, invoices and reports</Link></li>
              <li><Link className="text-accent hover:underline" to="/documents">Documents</Link></li>
              <li><Link className="text-accent hover:underline" to="/calendar">Calendar and deadlines</Link></li>
              <li><Link className="text-accent hover:underline" to="/integrations">Connected email, calendars and WhatsApp</Link></li>
            </ul>
          </Card>
          {b.role === "OWNER" && (
            <Card className="border-danger/30">
              <CardHeader title="Delete business" description="Permanently deletes this business and every record in it. This can't be undone." />
              <div className="px-5 pb-5"><Button variant="danger" size="sm" icon={Trash2} onClick={() => setConfirmOpen(true)}>Delete business</Button></div>
            </Card>
          )}
        </div>
      </div>
      <Modal open={confirmOpen} onClose={() => { setConfirmOpen(false); setConfirmName(""); remove.reset(); }} title="Delete this business?"
        footer={<><Button variant="secondary" onClick={() => setConfirmOpen(false)}>Cancel</Button><Button variant="danger" disabled={confirmName !== b.name} loading={remove.isPending} onClick={() => remove.mutate()}>Delete permanently</Button></>}>
        <div className="space-y-4">
          <p className="text-sm text-muted">All tasks, invoices, transactions, documents and settings for <strong className="text-text">{b.name}</strong> will be deleted.</p>
          <Field label={`Type "${b.name}" to confirm`}><Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoFocus /></Field>
          <ErrorText error={remove.error} />
        </div>
      </Modal>
    </>
  );
}
