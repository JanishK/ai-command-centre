import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlertTriangle, CheckCircle2, Clapperboard, Copy, KeyRound, Lightbulb, Loader2, RefreshCw, RotateCcw, Search, Unlink, Wifi, WifiOff, X, XCircle,
} from "lucide-react";
import { del, get, post } from "@/lib/api";
import { relative } from "@/lib/format";
import type { Role } from "@/lib/types";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorText, Modal, Skeleton, Stat } from "@/components/ui";

// Everything in `snapshot` comes from a script on the owner's computer, so it is
// rendered as plain text only (React escapes it) and never as HTML or a link.
interface Snapshot {
  generatedAt: string;
  healthy: boolean;
  stats: { videosGenerated?: number | null; videosPublished?: number | null; awaitingApproval?: number | null; ideasProposed?: number | null; totalViews?: number | null; subscribersGained?: number | null };
  channels: { name: string; connected: boolean; uploadsLeftToday?: number | null }[];
  awaiting: { id: number; title: string; description?: string | null; durationS?: number | null; qcScore?: number | null; channel?: string | null }[];
  ideas: { id: number; title: string; score?: number | null; angle?: string | null }[];
  runs: { id: number; kind: string; status: string; stage?: string | null; error?: string | null; createdAt?: string | null }[];
  alerts: { at: string; text: string }[];
  views: { date: string; views: number }[];
  topVideos: { id: number; title: string; views: number }[];
}
interface Command { id: string; action: string; params: { id?: number }; label: string; status: "QUEUED" | "SENT" | "DONE" | "FAILED" | "EXPIRED"; resultMessage: string | null; createdAt: string }
interface State {
  link: null | { tokenHint: string; createdAt: string; lastSyncAt: string | null; online: boolean; snapshot: Snapshot | null };
  commands: Command[];
}
type Action = "approve_video" | "reject_video" | "produce_idea" | "reject_idea" | "retry_run" | "cancel_run" | "run_discovery" | "refresh_stats";

const RANK: Record<Role, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };
const num = (n: number | null | undefined) => (n == null ? "–" : new Intl.NumberFormat("en-GB", { notation: n >= 100_000 ? "compact" : "standard" }).format(n));

export function ShortsFactoryPanel({ businessId, role }: { businessId: string; role: Role }) {
  const qc = useQueryClient();
  const key = ["automation", businessId];
  const q = useQuery({ queryKey: key, queryFn: () => get<State>(`/businesses/${businessId}/automation`), refetchInterval: 30_000 });
  const [token, setToken] = useState<{ token: string; apiUrl: string } | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [approve, setApprove] = useState<Snapshot["awaiting"][number] | null>(null);

  const link = useMutation({
    mutationFn: () => post<{ token: string; apiUrl: string }>(`/businesses/${businessId}/automation/link`),
    onSuccess: (r) => { setToken(r); qc.invalidateQueries({ queryKey: key }); },
  });
  const unlink = useMutation({
    mutationFn: () => del(`/businesses/${businessId}/automation/link`, {}),
    onSuccess: () => { setConfirmUnlink(false); qc.invalidateQueries({ queryKey: key }); },
  });
  const send = useMutation({
    mutationFn: (v: { action: Action; targetId?: number }) => post(`/businesses/${businessId}/automation/commands`, v),
    onSuccess: () => { setApprove(null); qc.invalidateQueries({ queryKey: key }); },
  });

  // Notifications link to #youtube; scroll there once the section has rendered.
  const loaded = !!q.data;
  useEffect(() => {
    if (loaded && window.location.hash === "#youtube") document.getElementById("youtube")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loaded]);

  const isOwner = role === "OWNER";
  const canAct = RANK[role] >= RANK.MEMBER;
  const canPublish = RANK[role] >= RANK.ADMIN;

  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.error || !q.data) return <ErrorText error={q.error} />;
  const { link: l, commands } = q.data;

  const tokenModal = (
    <Modal open={!!token} onClose={() => setToken(null)} title="Connect your Mac" size="lg" footer={<Button onClick={() => setToken(null)}>Done</Button>}>
      {token && <SetupSteps token={token.token} apiUrl={token.apiUrl} />}
    </Modal>
  );

  if (!l) {
    if (!isOwner) return null;
    return (
      <Card id="youtube">
        <CardHeader icon={Clapperboard} title="YouTube Shorts automation" description="Link Shorts Factory on your Mac to see and run it from here." />
        <div className="space-y-3 px-5 pb-5 text-[13px] text-muted">
          <p>Your Mac sends this page an update every minute and picks up anything you click here, like approving a video. Nothing on your Mac is opened to the internet.</p>
          <Button icon={KeyRound} loading={link.isPending} onClick={() => link.mutate()}>Connect Shorts Factory</Button>
          <ErrorText error={link.error} />
        </div>
        {tokenModal}
      </Card>
    );
  }

  const s = l.snapshot;
  const open = commands.filter((c) => c.status === "QUEUED" || c.status === "SENT");
  const pending = (action: Action) => open.some((c) => c.action === action);
  const act = (action: Action, targetId?: number) => send.mutate({ action, targetId });

  return (
    <section id="youtube" className="space-y-4">
      <Card>
        <CardHeader
          icon={Clapperboard}
          title="YouTube Shorts automation"
          description={
            <span className="inline-flex flex-wrap items-center gap-2">
              {l.online ? <Badge tone="success"><Wifi className="size-3" />Mac online</Badge> : <Badge tone="warning"><WifiOff className="size-3" />Mac offline</Badge>}
              {l.lastSyncAt ? <span>Last update {relative(l.lastSyncAt)}</span> : <span>Waiting for the first update from your Mac</span>}
            </span>
          }
        />
        <div className="space-y-4 px-5 pb-5">
            <div className="flex flex-wrap gap-2">
              {canAct && s && (
                <>
                  <Button size="sm" variant="secondary" icon={Search} disabled={pending("run_discovery")} onClick={() => act("run_discovery")}>Find new topics</Button>
                  <Button size="sm" variant="secondary" icon={RefreshCw} disabled={pending("refresh_stats")} onClick={() => act("refresh_stats")}>Refresh stats</Button>
                </>
              )}
              {isOwner && <Button size="sm" variant="ghost" icon={KeyRound} loading={link.isPending} onClick={() => link.mutate()} title="Make a new sync token; the old one stops working">New token</Button>}
              {isOwner && <Button size="sm" variant="ghost" icon={Unlink} onClick={() => setConfirmUnlink(true)}>Unlink</Button>}
            </div>
          {send.error && <ErrorText error={send.error} />}
          {!l.lastSyncAt && isOwner && (
            <Alert tone="accent" title="Finish setup on your Mac">
              Made a token but lost it? Click <b>New token</b> to see the setup steps again.
            </Alert>
          )}
          {l.lastSyncAt && !l.online && (
            <Alert tone="warning" icon={WifiOff} title="Your Mac hasn't checked in for a while">
              It may be asleep, off, or offline. Anything you click here waits up to 24 hours for it to come back.
            </Alert>
          )}
          {s && !s.healthy && <Alert tone="danger" icon={AlertTriangle} title="Shorts Factory reports a problem on your Mac">See the alerts below.</Alert>}
          {s && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Published" value={num(s.stats.videosPublished)} />
              <Stat label="Waiting for approval" value={num(s.stats.awaitingApproval ?? s.awaiting.length)} tone={s.awaiting.length ? "warning" : undefined} />
              <Stat label="Total views" value={num(s.stats.totalViews)} sub={s.stats.totalViews == null ? "Connect YouTube Analytics in Shorts Factory" : undefined} />
              <Stat label="Subscribers gained" value={num(s.stats.subscribersGained)} />
            </div>
          )}
          {s?.channels.length ? (
            <p className="text-[12px] text-muted">
              {s.channels.map((c) => `${c.name}${c.connected ? "" : " (not connected)"}${c.uploadsLeftToday != null ? ` · ${c.uploadsLeftToday} uploads left today` : ""}`).join("  ·  ")}
            </p>
          ) : null}
        </div>
      </Card>

      {s && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Waiting for your approval" description={canPublish ? "Approved videos publish at your next publish slot." : "Only an owner or admin can approve publishing."} />
            <ul className="divide-y divide-border px-5 pb-3">
              {s.awaiting.length === 0 && <li className="py-6 text-center text-[13px] text-muted">Nothing waiting. New videos appear here when they're ready.</li>}
              {s.awaiting.map((v) => {
                const busy = isPending(open, "approve_video", v.id) || isPending(open, "reject_video", v.id);
                return (
                  <li key={v.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="line-clamp-2 text-[13px] font-medium">{v.title}</p>
                      <p className="text-[12px] text-muted">
                        {[v.durationS != null && `${Math.round(v.durationS)}s`, v.qcScore != null && `Quality ${Math.round(v.qcScore * (v.qcScore <= 1 ? 100 : 1))}%`, v.channel].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {busy ? <Badge tone="accent"><Loader2 className="size-3 animate-spin" />Sent to your Mac</Badge> : (
                      <div className="flex gap-2">
                        {canPublish && <Button size="sm" icon={CheckCircle2} onClick={() => setApprove(v)}>Approve</Button>}
                        {canAct && <Button size="sm" variant="secondary" icon={X} onClick={() => act("reject_video", v.id)}>Reject</Button>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader icon={Lightbulb} title="Video ideas" description="Ideas Shorts Factory found and scored. Pick one to make next." />
            <ul className="divide-y divide-border px-5 pb-3">
              {s.ideas.length === 0 && <li className="py-6 text-center text-[13px] text-muted">No ideas waiting. Try <b>Find new topics</b>.</li>}
              {s.ideas.map((i) => {
                const busy = isPending(open, "produce_idea", i.id) || isPending(open, "reject_idea", i.id);
                return (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="line-clamp-2 text-[13px] font-medium">{i.title}</p>
                      {(i.angle || i.score != null) && <p className="truncate text-[12px] text-muted">{[i.score != null && `Score ${Math.round(i.score)}`, i.angle].filter(Boolean).join(" · ")}</p>}
                    </div>
                    {busy ? <Badge tone="accent"><Loader2 className="size-3 animate-spin" />Sent to your Mac</Badge> : canAct && (
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" icon={Clapperboard} onClick={() => act("produce_idea", i.id)}>Make video</Button>
                        <Button size="sm" variant="ghost" icon={X} onClick={() => act("reject_idea", i.id)} aria-label="Reject idea" />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader title="Views, last 30 days" />
            <div className="h-56 px-2 pb-4">
              {s.views.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={s.views.slice(-30)} margin={{ left: 8, right: 16, top: 8 }}>
                    <defs>
                      <linearGradient id="sfViews" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.25} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(5)} tick={{ fill: "var(--muted)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
                    <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} axisLine={false} tickLine={false} width={44} />
                    <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} />
                    <Area type="monotone" dataKey="views" stroke="var(--accent)" strokeWidth={2} fill="url(#sfViews)" />
                  </AreaChart>
                </ResponsiveContainer>
              ) : <EmptyState icon={Clapperboard} title="No views data yet">Stats appear once YouTube Analytics is connected in Shorts Factory and videos are published.</EmptyState>}
            </div>
            {s.topVideos.length > 0 && (
              <ul className="space-y-1 border-t border-border px-5 py-3 text-[13px]">
                {s.topVideos.slice(0, 5).map((v) => <li key={v.id} className="flex justify-between gap-3"><span className="truncate">{v.title}</span><span className="tabular-nums text-muted">{num(v.views)}</span></li>)}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Recent runs" description="What the factory has been working on." />
            <ul className="divide-y divide-border px-5 pb-3">
              {s.runs.length === 0 && <li className="py-6 text-center text-[13px] text-muted">No runs yet.</li>}
              {s.runs.map((r) => {
                const stuck = r.status === "failed" || r.status === "blocked";
                const active = r.status === "queued" || r.status === "running";
                const busy = isPending(open, "retry_run", r.id) || isPending(open, "cancel_run", r.id);
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px]"><span className="font-medium capitalize">{r.kind}</span> <span className="text-muted">#{r.id}{r.stage ? ` · ${r.stage.replaceAll("_", " ")}` : ""}</span></p>
                      {r.error && <p className="truncate text-[12px] text-danger">{r.error}</p>}
                    </div>
                    <Badge tone={stuck ? "danger" : r.status === "succeeded" ? "success" : active ? "accent" : "neutral"}>{r.status.replaceAll("_", " ")}</Badge>
                    {canAct && !busy && stuck && <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => act("retry_run", r.id)}>Retry</Button>}
                    {canAct && !busy && active && <Button size="sm" variant="ghost" icon={XCircle} onClick={() => act("cancel_run", r.id)}>Cancel</Button>}
                    {busy && <Loader2 className="size-4 animate-spin text-muted" />}
                  </li>
                );
              })}
            </ul>
          </Card>

          {s.alerts.length > 0 && (
            <Card>
              <CardHeader icon={AlertTriangle} title="Alerts from your Mac" />
              <ul className="space-y-2 px-5 pb-4 text-[13px]">
                {s.alerts.slice(-10).reverse().map((a) => <li key={a.at + a.text}><span className="text-muted">{a.at}</span> {a.text}</li>)}
              </ul>
            </Card>
          )}

          <Card>
            <CardHeader title="Your recent actions" description="Your Mac picks these up within about a minute." />
            <ul className="divide-y divide-border px-5 pb-3">
              {commands.length === 0 && <li className="py-6 text-center text-[13px] text-muted">Nothing yet.</li>}
              {commands.slice(0, 10).map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px]">{c.label}</p>
                    <p className="truncate text-[12px] text-muted">{relative(c.createdAt)}{c.resultMessage ? ` · ${c.resultMessage}` : ""}</p>
                  </div>
                  <StatusBadge status={c.status} />
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {tokenModal}
      <Modal
        open={!!approve}
        onClose={() => setApprove(null)}
        title="Approve for publishing?"
        footer={<><Button variant="secondary" onClick={() => setApprove(null)}>Cancel</Button><Button icon={CheckCircle2} loading={send.isPending} onClick={() => approve && act("approve_video", approve.id)}>Approve</Button></>}
      >
        <p className="text-sm">“{approve?.title}” will be uploaded to YouTube at your next publish slot.</p>
        {approve?.description && <p className="mt-2 line-clamp-4 text-[13px] text-muted">{approve.description}</p>}
        <ErrorText error={send.error} />
      </Modal>
      <Modal
        open={confirmUnlink}
        onClose={() => setConfirmUnlink(false)}
        title="Unlink Shorts Factory?"
        footer={<><Button variant="secondary" onClick={() => setConfirmUnlink(false)}>Cancel</Button><Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate()}>Unlink</Button></>}
      >
        <p className="text-sm">Your Mac's token stops working at once and this page forgets the last update. Shorts Factory itself keeps running on your Mac.</p>
      </Modal>
    </section>
  );
}

function isPending(open: Command[], action: Action, id: number) {
  return open.some((c) => c.action === action && c.params?.id === id);
}

function StatusBadge({ status }: { status: Command["status"] }) {
  if (status === "DONE") return <Badge tone="success">Done</Badge>;
  if (status === "FAILED") return <Badge tone="danger">Failed</Badge>;
  if (status === "EXPIRED") return <Badge>Expired</Badge>;
  return <Badge tone="accent"><Loader2 className="size-3 animate-spin" />{status === "QUEUED" ? "Waiting for Mac" : "Running"}</Badge>;
}

function SetupSteps({ token, apiUrl }: { token: string; apiUrl: string }) {
  const [copied, setCopied] = useState(false);
  const lines = `COMMAND_CENTRE_URL=${apiUrl}\nCOMMAND_CENTRE_TOKEN=${token}`;
  return (
    <div className="space-y-4 text-sm">
      <Alert tone="warning" title="Copy this now">This token is shown only once. Anyone who has it can see your Shorts Factory status, so don't share it.</Alert>
      <ol className="list-decimal space-y-3 pl-5">
        <li>
          Open the <code>.env</code> file in your <code>shorts-factory</code> folder and add these two lines:
          <div className="relative mt-2">
            <pre className="overflow-x-auto rounded-lg bg-surface-2 p-3 pr-12 text-[12px] leading-relaxed">{lines}</pre>
            <Button
              size="sm"
              variant="ghost"
              icon={Copy}
              className="absolute right-1 top-1"
              aria-label="Copy"
              onClick={() => { navigator.clipboard?.writeText(lines).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }}
            >{copied ? "Copied" : ""}</Button>
          </div>
        </li>
        <li>In Terminal, in the same folder, run <code>python3 ops/command_centre.py --install</code> once. It starts at login and syncs every minute.</li>
        <li>Come back here. This page shows <b>Mac online</b> within a minute or two (the first one can take longer while the server wakes up).</li>
      </ol>
    </div>
  );
}
