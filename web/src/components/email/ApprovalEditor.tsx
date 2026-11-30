import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, FileInput, Send, Sparkles, X } from "lucide-react";
import { ApiError, patch, post } from "@/lib/api";
import type { Approval } from "@/lib/types";
import { dateTime } from "@/lib/format";
import { Alert, Badge, Button, DemoBadge, ErrorText, Field, Input, Modal, Textarea } from "@/components/ui";

const list = (v: string) => v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/**
 * The approval card for an AI-drafted email: read → edit → approve → send.
 * Nothing is sent until the owner confirms in the dialog; the server
 * re-validates everything and asks again for recipients new to the thread.
 */
export function ApprovalEditor({ approval, canSend, isDemo, accountAddress, onDone }: { approval: Approval; canSend: boolean; isDemo: boolean; accountAddress: string; onDone?: () => void }) {
  const qc = useQueryClient();
  const e = approval.effective!;
  const [v, setV] = useState({ to: e.to.join(", "), cc: e.cc.join(", "), subject: e.subject, body: e.body });
  const [confirm, setConfirm] = useState<null | { newRecipients?: string[] }>(null);
  const dirty = v.to !== e.to.join(", ") || v.cc !== e.cc.join(", ") || v.subject !== e.subject || v.body !== e.body;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["approvals"] }); qc.invalidateQueries({ queryKey: ["thread"] }); qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["overview"] }); };

  const save = useMutation({ mutationFn: () => patch(`/approvals/${approval.id}`, { to: list(v.to), cc: list(v.cc), subject: v.subject, body: v.body }), onSuccess: refresh });
  const send = useMutation({
    mutationFn: async (ack: boolean) => {
      if (dirty) await save.mutateAsync();
      return post<{ delivered: boolean }>(`/approvals/${approval.id}/send`, { confirm: true, acknowledgeNewRecipients: ack });
    },
    onSuccess: () => { setConfirm(null); refresh(); onDone?.(); },
    onError: (err) => { if (err instanceof ApiError && err.code === "new_recipients") setConfirm({ newRecipients: err.details?.map((d) => d.message) }); },
  });
  const toDrafts = useMutation({ mutationFn: async () => { if (dirty) await save.mutateAsync(); return post(`/approvals/${approval.id}/save-draft`); }, onSuccess: refresh });
  const reject = useMutation({ mutationFn: () => post(`/approvals/${approval.id}/reject`), onSuccess: () => { refresh(); onDone?.(); } });

  if (approval.status !== "PENDING") {
    return (
      <div className="rounded-xl border border-border bg-surface-2/50 p-4 text-[13px]">
        <p className="flex items-center gap-2 font-medium">
          {approval.status === "EXECUTED" ? <><Check className="size-4 text-success" />Sent{isDemo && " (demo, not delivered)"}</> : <><X className="size-4 text-muted" />{approval.status === "REJECTED" ? "Rejected" : approval.status}</>}
        </p>
        <p className="mt-1 line-clamp-2 text-muted">{e.body}</p>
      </div>
    );
  }

  const sendError = send.error instanceof ApiError && send.error.code === "new_recipients" ? null : send.error;

  return (
    <div className="rounded-xl border border-accent/40 bg-accent-soft/30 p-4 animate-in">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Sparkles className="size-4 text-accent" />
        <p className="text-[13px] font-semibold">Suggested reply, awaiting your approval</p>
        {isDemo && <DemoBadge />}
        {approval.aiResponse && <span className="text-xs text-muted">Drafted {dateTime(approval.aiResponse.createdAt)}</span>}
        {dirty && <Badge tone="accent">Edited</Badge>}
      </div>
      {e.assumptions && e.assumptions.length > 0 && (
        <div className="mb-3"><Alert tone="warning" icon={AlertTriangle} title="Check before sending"><ul className="list-disc pl-4">{e.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></Alert></div>
      )}
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="To"><Input value={v.to} onChange={(ev) => setV({ ...v, to: ev.target.value })} /></Field>
          <Field label="Cc"><Input value={v.cc} onChange={(ev) => setV({ ...v, cc: ev.target.value })} placeholder="Optional" /></Field>
        </div>
        <Field label="Subject"><Input value={v.subject} onChange={(ev) => setV({ ...v, subject: ev.target.value })} /></Field>
        <Field label="Message"><Textarea value={v.body} onChange={(ev) => setV({ ...v, body: ev.target.value })} className="min-h-48 leading-relaxed" /></Field>
      </div>
      {approval.failureReason && <div className="mt-3"><Alert tone="danger" title="Last attempt failed">{approval.failureReason}</Alert></div>}
      <div className="mt-3 space-y-2"><ErrorText error={sendError ?? save.error ?? toDrafts.error ?? reject.error} /></div>
      {toDrafts.isSuccess && <div className="mt-3"><Alert tone="success" title={`Saved to ${accountAddress}'s Drafts folder.`} /></div>}
      {!canSend && (
        <div className="mt-3"><Alert tone="neutral" title={`Sending isn't enabled for ${accountAddress}`}>The app connected with read-only access. <Link to="/integrations" className="font-medium underline">Enable sending</Link> to approve and send from here.</Alert></div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={Send} disabled={!canSend} onClick={() => setConfirm({})}>Approve and send</Button>
        {dirty && <Button variant="secondary" loading={save.isPending} onClick={() => save.mutate()}>Save edits</Button>}
        {canSend && !isDemo && <Button variant="secondary" icon={FileInput} loading={toDrafts.isPending} onClick={() => toDrafts.mutate()}>Save to Drafts</Button>}
        <Button variant="ghost" loading={reject.isPending} onClick={() => reject.mutate()}>Reject</Button>
      </div>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.newRecipients ? "Send to someone new?" : "Send this email?"}
        footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button><Button icon={Send} loading={send.isPending} onClick={() => send.mutate(!!confirm?.newRecipients)}>{confirm?.newRecipients ? "Yes, send" : "Send now"}</Button></>}>
        <div className="space-y-3 text-sm">
          {confirm?.newRecipients && <Alert tone="warning" icon={AlertTriangle} title="These people aren't in the conversation">{confirm.newRecipients.join(", ")}</Alert>}
          <dl className="grid grid-cols-[60px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted">From</dt><dd className="break-all">{accountAddress}</dd>
            <dt className="text-muted">To</dt><dd className="break-all">{list(v.to).join(", ")}</dd>
            {list(v.cc).length > 0 && <><dt className="text-muted">Cc</dt><dd className="break-all">{list(v.cc).join(", ")}</dd></>}
            <dt className="text-muted">Subject</dt><dd>{v.subject}</dd>
          </dl>
          {isDemo ? <Alert tone="warning" title="Demo inbox">The reply is recorded in the conversation but not delivered to anyone.</Alert>
            : <p className="text-[13px] text-muted">This sends a real email from your account. It can't be unsent.</p>}
          <ErrorText error={sendError} />
        </div>
      </Modal>
    </div>
  );
}
