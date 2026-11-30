import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, ChevronDown, Landmark, Mail, MessageCircle, Server, type LucideIcon } from "lucide-react";
import { get } from "@/lib/api";
import { Alert, Badge, Card, ErrorText, PageHeader, Skeleton, cn } from "@/components/ui";

interface Integration { provider: string; label: string; phase: number; appConfigured: boolean; connectFlowAvailable: boolean; connections: { id: string; status: string }[] }

const ICON: Record<string, LucideIcon> = { ANTHROPIC: Bot, GOOGLE: Mail, MICROSOFT: Mail, IMAP: Server, WHATSAPP: MessageCircle, OPEN_BANKING: Landmark };

// Setup guides. These describe the real steps at each provider; nothing here
// pretends a connection exists.
const GUIDES: Record<string, { what: string; steps: string[]; env: string[]; scopes?: string[]; note?: string }> = {
  ANTHROPIC: {
    what: "Powers the daily briefing now, and the assistant, drafting and analysis in later phases.",
    steps: [
      "Sign in at console.anthropic.com (this is separate from a Claude.ai chat subscription, which does not give apps API access).",
      "Add billing, then go to API keys and create a key for this app.",
      "Paste it into server/.env as ANTHROPIC_API_KEY and restart the server.",
      "Optional: set a monthly spend limit in the Console.",
    ],
    env: ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL (default claude-opus-5-5)"],
    note: "The key is only read by the server. It is never sent to the browser or stored in the database.",
  },
  GOOGLE: {
    what: "Read Gmail / Google Workspace inboxes and calendars. Sending is requested separately, later.",
    steps: [
      "In Google Cloud Console, create a project and enable the Gmail API and Google Calendar API.",
      "Configure the OAuth consent screen (Internal for Workspace, or External with test users).",
      "Create an OAuth client of type Web application with redirect URI http://localhost:4000/api/integrations/google/callback.",
      "Put the client ID and secret in server/.env.",
      "Gmail read scopes are 'restricted': a public app needs Google verification and a security assessment. For your own accounts, test-user mode works.",
    ],
    env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    scopes: ["openid email", "gmail.readonly", "calendar.readonly", "(later, separately) gmail.compose / gmail.send"],
  },
  MICROSOFT: {
    what: "Read Outlook / Microsoft 365 mail and calendars via Microsoft Graph.",
    steps: [
      "In the Microsoft Entra admin centre, open App registrations and create a new registration.",
      "Add a Web redirect URI: http://localhost:4000/api/integrations/microsoft/callback.",
      "Under Certificates & secrets, create a client secret.",
      "Under API permissions, add delegated Mail.Read, Calendars.Read, offline_access, User.Read.",
      "Put the client ID, secret and tenant in server/.env.",
    ],
    env: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "MICROSOFT_TENANT_ID"],
    scopes: ["Mail.Read", "Calendars.Read", "offline_access", "(later, separately) Mail.Send"],
  },
  IMAP: {
    what: "Other providers. Only supported where the provider offers OAuth or app-specific passwords.",
    steps: ["Planned for Phase 2. This app will never ask for your main email password."],
    env: [],
  },
  WHATSAPP: {
    what: "Receive customer messages and send owner-approved replies through Meta's official Cloud API.",
    steps: [
      "Create a Meta Business account and verify the business.",
      "In Meta for Developers, create an app and add the WhatsApp product.",
      "Register a phone number that isn't used in the WhatsApp app, and note its Phone Number ID.",
      "Create a System User with a permanent access token (whatsapp_business_messaging).",
      "Set a webhook URL (must be public HTTPS) with a verify token, and subscribe to messages. Requests are verified with your App Secret.",
      "Business-initiated messages outside the 24-hour window need pre-approved templates.",
    ],
    env: ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"],
    note: "Unofficial WhatsApp Web automation is deliberately not supported: it breaks WhatsApp's terms and risks bans.",
  },
  OPEN_BANKING: {
    what: "Automatic bank transactions through an FCA-authorised Open Banking provider (e.g. TrueLayer, Plaid, GoCardless Bank Account Data).",
    steps: ["Planned for Phase 5. CSV and statement import will come first.", "Read-only access only. This app will never initiate payments."],
    env: [],
  },
};

export function IntegrationsPage() {
  const q = useQuery({ queryKey: ["integrations"], queryFn: () => get<{ integrations: Integration[] }>("/integrations") });
  const [open, setOpen] = useState<string | null>("ANTHROPIC");

  return (
    <>
      <PageHeader title="Integrations" description="Connect services with official, permission-limited access. Nothing shows as connected until it really is." />
      <div className="mb-5"><Alert tone="neutral" title="How connections work">Each service uses its official API and OAuth where available, read-only first. Tokens are encrypted on the server, and disconnecting revokes and deletes them. You'll never be asked for an email password.</Alert></div>
      <ErrorText error={q.error} />
      <div className="space-y-3">
        {q.isLoading && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
        {q.data?.integrations.map((i) => {
          const Icon = ICON[i.provider] ?? Server;
          const g = GUIDES[i.provider];
          const connected = i.connections.some((c) => c.status === "CONNECTED");
          const isOpen = open === i.provider;
          return (
            <Card key={i.provider} className="overflow-hidden">
              <button className="flex w-full items-center gap-3 px-5 py-4 text-left" onClick={() => setOpen(isOpen ? null : i.provider)} aria-expanded={isOpen}>
                <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-2"><Icon className="size-[18px]" /></div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{i.label}</p>
                  <p className="truncate text-xs text-muted">{g?.what}</p>
                </div>
                {connected ? <Badge tone="success">Connected</Badge>
                  : i.provider === "ANTHROPIC" ? (i.appConfigured ? <Badge tone="success">Key configured</Badge> : <Badge>Not configured</Badge>)
                  : <Badge>{i.appConfigured ? "Credentials added · connect flow in Phase " : "Not connected · Phase "}{i.phase}</Badge>}
                <ChevronDown className={cn("size-4 shrink-0 text-muted transition", isOpen && "rotate-180")} />
              </button>
              {isOpen && g && (
                <div className="border-t border-border bg-surface-2/40 px-5 py-4 text-[13px] animate-in">
                  <p className="mb-2 font-medium">Setup</p>
                  <ol className="list-decimal space-y-1.5 pl-5 text-muted">{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                  {g.env.length > 0 && (
                    <>
                      <p className="mb-1.5 mt-4 font-medium">Server environment variables</p>
                      <div className="flex flex-wrap gap-1.5">{g.env.map((e) => <code key={e} className="rounded-md bg-surface px-1.5 py-0.5 text-xs">{e}</code>)}</div>
                    </>
                  )}
                  {g.scopes && (
                    <>
                      <p className="mb-1.5 mt-4 font-medium">Permissions requested (least privilege)</p>
                      <div className="flex flex-wrap gap-1.5">{g.scopes.map((e) => <code key={e} className="rounded-md bg-surface px-1.5 py-0.5 text-xs">{e}</code>)}</div>
                    </>
                  )}
                  {g.note && <p className="mt-4 text-muted">{g.note}</p>}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
