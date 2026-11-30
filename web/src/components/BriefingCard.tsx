import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { RefreshCw, Sparkles } from "lucide-react";
import { ApiError, get, post } from "@/lib/api";
import { Alert, Button, Card, CardHeader, DemoBadge, Skeleton } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { Markdownish } from "./Markdownish";

interface Briefing { text: string; model: string; containsDemoData: boolean; generatedAt: string }

export function BriefingCard({ businessId }: { businessId: string }) {
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => get<{ configured: boolean; model: string }>("/ai/status") });
  const gen = useMutation({ mutationFn: () => post<Briefing>("/ai/briefing", businessId === "all" ? {} : { businessId }) });
  const notConfigured = status.data && !status.data.configured;

  return (
    <Card className="overflow-hidden">
      <CardHeader
        icon={Sparkles}
        title="Daily briefing"
        description={gen.data ? <>Generated {dateTime(gen.data.generatedAt)} by {gen.data.model} {gen.data.containsDemoData && <DemoBadge />}</> : "Claude summarises your verified records and suggests today's priorities."}
        action={status.data?.configured && (
          <Button size="sm" variant={gen.data ? "secondary" : "primary"} icon={gen.data ? RefreshCw : Sparkles} loading={gen.isPending} onClick={() => gen.mutate()}>
            {gen.data ? "Regenerate" : "Generate"}
          </Button>
        )}
      />
      <div className="px-5 pb-5">
        {status.isLoading ? <Skeleton className="h-16 w-full" /> : notConfigured ? (
          <Alert tone="accent" title="Connect Claude to turn on briefings">
            Add your Anthropic API key to <code className="rounded bg-surface px-1">server/.env</code> as <code className="rounded bg-surface px-1">ANTHROPIC_API_KEY</code> and restart the server. The key stays on the server and is never sent to your browser. <Link to="/integrations" className="font-medium underline">Setup steps</Link>
          </Alert>
        ) : gen.isPending ? (
          <div className="space-y-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-2/3" /></div>
        ) : gen.error ? (
          <Alert tone="danger" title={(gen.error as ApiError).message} />
        ) : gen.data ? (
          <Markdownish text={gen.data.text} />
        ) : (
          <p className="text-[13px] text-muted">Only totals and task titles are sent to Claude, from businesses where AI access is on. No email or message content is shared.</p>
        )}
      </div>
    </Card>
  );
}
