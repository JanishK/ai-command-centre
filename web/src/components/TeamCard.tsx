import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, UserPlus, Users } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import type { Role } from "@/lib/types";
import { date, relative } from "@/lib/format";
import { useMe } from "@/hooks/useAuth";
import { Alert, Badge, Button, Card, CardHeader, ErrorText, Field, Input, Modal, Select } from "@/components/ui";

export interface Member { id: string; role: Role; user: { id: string; name: string; email: string }; since: string }
interface Invitation { id: string; role: Role; email: string | null; createdAt: string; expiresAt: string }

const ROLE_HINT: Record<string, string> = {
  ADMIN: "Manage data, integrations and members (not ownership)",
  MEMBER: "Day-to-day work: tasks, emails, finances",
  VIEWER: "Read-only",
};

export function TeamCard({ businessId, businessName, myRole, members }: { businessId: string; businessName: string; myRole: Role; members: Member[] }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useMe();
  const isAdmin = myRole === "OWNER" || myRole === "ADMIN";
  const invites = useQuery({ queryKey: ["invitations", businessId], queryFn: () => get<{ invitations: Invitation[] }>(`/businesses/${businessId}/invitations`), enabled: isAdmin });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["business", businessId] }); qc.invalidateQueries({ queryKey: ["invitations", businessId] }); };

  const [inviteOpen, setInviteOpen] = useState(false);
  const [form, setForm] = useState({ role: "MEMBER", email: "" });
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<null | Member>(null);
  const create = useMutation({ mutationFn: () => post<{ link: string }>(`/businesses/${businessId}/invitations`, form), onSuccess: (r) => { setLink(r.link); refresh(); } });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/businesses/${businessId}/invitations/${id}`), onSuccess: refresh });
  const changeRole = useMutation({ mutationFn: (v: { id: string; role: string }) => patch(`/businesses/${businessId}/members/${v.id}`, { role: v.role }), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: (m: Member) => del(`/businesses/${businessId}/members/${m.id}`),
    onSuccess: (_r, m) => { setConfirm(null); if (m.user.id === me?.user?.id) { qc.invalidateQueries(); navigate("/businesses"); } else refresh(); },
  });
  const closeInvite = () => { setInviteOpen(false); setLink(null); setCopied(false); setForm({ role: "MEMBER", email: "" }); create.reset(); };
  const copy = async () => { if (!link) return; await navigator.clipboard.writeText(link); setCopied(true); };

  const canRemove = (m: Member) => {
    if (m.user.id === me?.user?.id) return m.role !== "OWNER" || members.filter((x) => x.role === "OWNER").length > 1; // leave, unless the only owner
    if (m.role === "OWNER") return false;
    return myRole === "OWNER" || (myRole === "ADMIN" && m.role !== "ADMIN");
  };
  const roleOptions = myRole === "OWNER" ? ["ADMIN", "MEMBER", "VIEWER"] : ["MEMBER", "VIEWER"];

  return (
    <Card>
      <CardHeader icon={Users} title="People with access" action={isAdmin ? <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setInviteOpen(true)}>Invite</Button> : undefined} />
      <ul className="divide-y divide-border px-5 pb-3">
        {members.map((m) => {
          const self = m.user.id === me?.user?.id;
          return (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1"><p className="truncate text-[13.5px] font-medium">{m.user.name}{self && <span className="text-muted"> (you)</span>}</p><p className="truncate text-xs text-muted">{m.user.email}</p></div>
              <div className="flex items-center gap-1.5">
                {myRole === "OWNER" && !self && m.role !== "OWNER" ? (
                  <Select aria-label={`Role for ${m.user.name}`} className="h-8 w-28 py-0 text-xs" value={m.role} disabled={changeRole.isPending} onChange={(e) => changeRole.mutate({ id: m.id, role: e.target.value })}>
                    {["ADMIN", "MEMBER", "VIEWER"].map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}
                  </Select>
                ) : <Badge tone={m.role === "OWNER" ? "accent" : "neutral"}>{m.role.toLowerCase()}</Badge>}
                {canRemove(m) && <Button size="sm" variant="ghost" onClick={() => setConfirm(m)}>{self ? "Leave" : "Remove"}</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="px-5"><ErrorText error={changeRole.error ?? revoke.error} /></div>
      {isAdmin && !!invites.data?.invitations.length && (
        <div className="border-t border-border px-5 py-3">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Open invitations</p>
          <ul className="space-y-2">
            {invites.data.invitations.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2 text-[13px]">
                <div className="min-w-0"><p className="truncate">{i.email ?? "Anyone with the link"} · {i.role.toLowerCase()}</p><p className="text-xs text-muted">Expires {relative(i.expiresAt)}</p></div>
                <Button size="sm" variant="ghost" loading={revoke.isPending && revoke.variables === i.id} onClick={() => revoke.mutate(i.id)}>Revoke</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Modal open={inviteOpen} onClose={closeInvite} title={`Invite someone to ${businessName}`}>
        {link ? (
          <div className="space-y-4">
            <Alert tone="success" title="Invitation link created">Send it to them yourself, for example by message. It's shown only once, works once and expires in 7 days.</Alert>
            <div className="flex gap-2"><Input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invitation link" className="font-mono text-xs" /><Button variant="secondary" icon={copied ? Check : Copy} onClick={copy}>{copied ? "Copied" : "Copy"}</Button></div>
            <div className="flex justify-end"><Button onClick={closeInvite}>Done</Button></div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <Field label="Role" hint={ROLE_HINT[form.role]}>
              <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{roleOptions.map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}</Select>
            </Field>
            <Field label="Their email (optional)" hint="If set, only an account with this email can use the link. Recommended."><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" /></Field>
            <p className="flex items-start gap-2 text-xs text-muted"><Link2 className="mt-0.5 size-3.5 shrink-0" />The app doesn't send email, so you'll get a link to share. They'll need to sign in or create an account to accept.</p>
            <ErrorText error={create.error} />
            <div className="flex justify-end"><Button type="submit" loading={create.isPending}>Create link</Button></div>
          </form>
        )}
      </Modal>

      <Modal open={!!confirm} onClose={() => { setConfirm(null); remove.reset(); }} title={confirm?.user.id === me?.user?.id ? `Leave ${businessName}?` : `Remove ${confirm?.user.name}?`}
        footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" loading={remove.isPending} onClick={() => confirm && remove.mutate(confirm)}>{confirm?.user.id === me?.user?.id ? "Leave" : "Remove"}</Button></>}>
        <p className="text-sm text-muted">{confirm?.user.id === me?.user?.id ? "You'll lose access straight away. An admin can invite you again." : `They'll lose access straight away. They joined ${confirm ? date(confirm.since, { day: "numeric", month: "short", year: "numeric" }) : ""}.`}</p>
        <div className="mt-3"><ErrorText error={remove.error} /></div>
      </Modal>
    </Card>
  );
}
