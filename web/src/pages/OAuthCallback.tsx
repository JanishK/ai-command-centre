import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { post } from "@/lib/api";
import { Button, Card } from "@/components/ui";

/**
 * The provider redirects here (not to the API) because the session cookie is
 * SameSite=Strict and isn't sent on a cross-site redirect. This page then
 * posts the code and state to the API with the cookie; the server checks the
 * state is single-use and belongs to this session before exchanging the code.
 */
export function OAuthCallbackPage() {
  const { provider } = useParams();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const ran = useRef(false);
  const [state, setState] = useState<{ status: "working" } | { status: "ok"; address: string; canSend: boolean; purpose: string } | { status: "error"; message: string }>({ status: "working" });

  useEffect(() => {
    if (ran.current) return; // codes are single use; guard against StrictMode double effects
    ran.current = true;
    const code = params.get("code");
    const st = params.get("state");
    const err = params.get("error");
    window.history.replaceState(null, "", window.location.pathname); // keep the code out of history
    if (err) { setState({ status: "error", message: err === "access_denied" ? "You cancelled the sign-in, so nothing was connected." : `The provider returned an error: ${err}` }); return; }
    if (!code || !st || (provider !== "google" && provider !== "microsoft")) { setState({ status: "error", message: "This link is incomplete. Start the connection again from Integrations." }); return; }
    post<{ account: { address: string; canSend: boolean }; purpose: string }>(`/email/oauth/${provider}/complete`, { code, state: st })
      .then(({ account, purpose }) => {
        setState({ status: "ok", address: account.address, canSend: account.canSend, purpose });
        qc.invalidateQueries();
      })
      .catch((e: Error) => setState({ status: "error", message: e.message }));
  }, [params, provider, qc]);

  return (
    <div className="mx-auto max-w-md pt-10">
      <Card className="p-6 text-center">
        {state.status === "working" && <><Loader2 className="mx-auto size-6 animate-spin text-muted" /><p className="mt-3 text-sm">Finishing the connection…</p></>}
        {state.status === "ok" && (
          <>
            <CheckCircle2 className="mx-auto size-7 text-success" />
            <p className="mt-3 font-medium">{state.address} is connected</p>
            <p className="mt-1 text-[13px] text-muted">{state.purpose === "enable_calendar" ? "Calendar access is on (read-only). Your events are syncing." : <>{state.canSend ? "Reading and approved sending are enabled." : "Read-only for now. You can enable sending separately on the Integrations page."} Your recent mail is syncing.</>}</p>
            <div className="mt-5 flex justify-center gap-2">{state.purpose === "enable_calendar" ? <Link to="/calendar"><Button>Open calendar</Button></Link> : <Link to="/emails"><Button>Open emails</Button></Link>}<Link to="/integrations"><Button variant="secondary">Integrations</Button></Link></div>
          </>
        )}
        {state.status === "error" && (
          <>
            <XCircle className="mx-auto size-7 text-danger" />
            <p className="mt-3 font-medium">Couldn't connect</p>
            <p className="mt-1 break-words text-[13px] text-muted">{state.message}</p>
            <div className="mt-5"><Link to="/integrations"><Button variant="secondary">Back to Integrations</Button></Link></div>
          </>
        )}
      </Card>
    </div>
  );
}
