import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserPlus } from "lucide-react";
import { post } from "@/lib/api";
import { relative } from "@/lib/format";
import { useMe } from "@/hooks/useAuth";
import { Alert, Button, Card, ErrorText } from "@/components/ui";

const KEY = "pendingInvite";
const read = () => { try { return sessionStorage.getItem(KEY); } catch { return null; } };
const write = (v: string | null) => { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } };

interface Preview { business: { id: string; name: string }; role: string; invitedBy: string | null; expiresAt: string; alreadyMember: boolean; emailMismatch: boolean }

// The token arrives in the URL fragment (never sent to the server in a request
// line). It's moved to sessionStorage and removed from the address bar, so it
// survives a detour through sign-in without lingering in history.
export function InvitePage() {
  const [token] = useState(() => {
    const fromHash = window.location.hash.slice(1);
    if (fromHash) { write(fromHash); window.history.replaceState(null, "", "/invite"); }
    return fromHash || read();
  });
  const { data: me, isLoading } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const signedIn = !!me?.user;
  const preview = useQuery({ queryKey: ["invite", token], queryFn: () => post<Preview>("/invitations/preview", { token }), enabled: signedIn && !!token, retry: false });
  const accept = useMutation({
    mutationFn: () => post<{ business: { id: string } }>("/invitations/accept", { token }),
    onSuccess: (r) => { write(null); qc.invalidateQueries(); navigate(`/businesses/${r.business.id}`, { replace: true }); },
  });
  useEffect(() => { if (preview.error) write(null); }, [preview.error]);
  const decline = () => { write(null); navigate("/", { replace: true }); };

  let body;
  if (!token) body = <Alert tone="warning" title="No invitation found">Open the full link you were sent. If it still doesn't work, ask for a new one.</Alert>;
  else if (isLoading || (signedIn && preview.isLoading)) body = <div className="grid place-items-center py-8"><Loader2 className="size-5 animate-spin text-muted" /></div>;
  else if (!signedIn) body = (
    <div className="space-y-4">
      <p className="text-sm text-muted">You've been invited to join a business on Command Centre. Sign in or create an account to see the invitation.</p>
      <div className="flex flex-wrap gap-2"><Link to="/login"><Button>Sign in</Button></Link><Link to="/register"><Button variant="secondary">Create an account</Button></Link></div>
    </div>
  );
  else if (preview.error) body = <><ErrorText error={preview.error} /><div className="mt-4"><Link to="/"><Button variant="secondary">Go to the dashboard</Button></Link></div></>;
  else if (preview.data) {
    const p = preview.data;
    body = (
      <div className="space-y-4">
        <p className="text-sm">{p.invitedBy ? <><strong>{p.invitedBy}</strong> invited you</> : "You've been invited"} to join <strong>{p.business.name}</strong> as <strong>{p.role.toLowerCase()}</strong>.</p>
        <p className="text-xs text-muted">The invitation expires {relative(p.expiresAt)}.</p>
        {p.alreadyMember && <Alert tone="neutral" title="You're already a member of this business." />}
        {p.emailMismatch && <Alert tone="warning" title="This invitation is for a different email address">Sign in with the account it was sent to.</Alert>}
        <ErrorText error={accept.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={decline}>Not now</Button>
          <Button icon={UserPlus} disabled={p.alreadyMember || p.emailMismatch} loading={accept.isPending} onClick={() => accept.mutate()}>Join {p.business.name}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-h-full place-items-center px-4 py-12">
      <Card className="w-full max-w-md p-6">
        <h1 className="mb-4 text-lg font-semibold tracking-tight">Team invitation</h1>
        {body}
      </Card>
    </div>
  );
}
