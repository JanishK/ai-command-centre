import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CalendarDays, ChevronDown, Landmark, LogIn, Mail, MessageCircle, RefreshCw, Send, Server, Unplug, type LucideIcon } from "lucide-react";
import { del, get, post } from "@/lib/api";
import type { Business, EmailAccount } from "@/lib/types";
import { relative } from "@/lib/format";
import { Alert, Badge, BusinessDot, Button, Card, ErrorText, Modal, PageHeader, Select, Skeleton, cn } from "@/components/ui";

interface Integration { provider: string; label: string; phase: number; appConfigured: boolean; connectFlowAvailable: boolean; connections: { id: string; status: string }[]; defaultPhoneNumberId?: string | null; webhookPath?: string }

const ICON: Record<string, LucideIcon> = { ANTHROPIC: Bot, GOOGLE: Mail, MICROSOFT: Mail, IMAP: Server, WHATSAPP: MessageCircle, OPEN_BANKING: Landmark };

// The app and API share one origin, so the address in the browser is the
// APP_ORIGIN the server builds redirect URIs from.
const ORIGIN = window.location.origin;
const WEBHOOK = ORIGIN.startsWith("https://") ? `${ORIGIN}/api/whatsapp/webhook` : "https://<your public domain>/api/whatsapp/webhook";

// Setup guides. These describe the real steps at each provider; nothing here
// pretends a connection exists.
const GUIDES: Record<string, { what: string; steps: string[]; env: string[]; scopes?: string[]; note?: string }> = {
  ANTHROPIC: {
    what: "Powers the AI assistant, daily briefing, email and WhatsApp summaries, draft replies, category suggestions and document summaries.",
    steps: [
      "Sign in at console.anthropic.com (this is separate from a Claude.ai chat subscription, which does not give apps API access).",
      "Add billing, then go to API keys and create a key for this app.",
      `Add it to the server's settings (Environment in your Render service, or server/.env when running locally) as ANTHROPIC_API_KEY, then redeploy or restart.`,
      "Optional: set a monthly spend limit in the Console.",
    ],
    env: ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL (default claude-opus-5-5)"],
    note: "The key is only read by the server. It is never sent to the browser or stored in the database.",
  },
  GOOGLE: {
    what: "Read Gmail / Google Workspace inboxes. Sending is a separate permission you grant per account.",
    steps: [
      "In Google Cloud Console, create a project and enable the Gmail API (and the Google Calendar API if you'll add calendars).",
      "Configure the OAuth consent screen (Internal for Workspace, or External with your own addresses as test users).",
      `Create an OAuth client of type Web application with authorised redirect URI ${ORIGIN}/oauth/callback/google.`,
      `Add the client ID and secret to the server's settings (Environment in your Render service, or server/.env when running locally), then redeploy or restart. A Connect button then appears here.`,
      "Gmail read scopes are 'restricted': a public app needs Google verification and a security assessment. For your own accounts, test-user mode works.",
    ],
    env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    scopes: ["openid email", "gmail.readonly", "(only if you enable sending) gmail.compose", "(only if you add the calendar) calendar.events.readonly"],
    note: "Disconnecting revokes the app's access at Google and deletes the tokens and synced mail from this app.",
  },
  MICROSOFT: {
    what: "Read Outlook / Microsoft 365 mail via Microsoft Graph. Sending is a separate permission you grant per account.",
    steps: [
      "In the Microsoft Entra admin centre, open App registrations and create a new registration (choose which account types may sign in).",
      `Add a Web redirect URI: ${ORIGIN}/oauth/callback/microsoft.`,
      "Under Certificates & secrets, create a client secret.",
      "Under API permissions, add delegated User.Read, Mail.Read and offline_access (and Mail.ReadWrite, Mail.Send if you'll enable sending; Calendars.Read if you'll add the calendar).",
      `Add the client ID, secret and tenant (or 'common') to the server's settings (Environment in your Render service, or server/.env when running locally), then redeploy or restart.`,
    ],
    env: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "MICROSOFT_TENANT_ID"],
    scopes: ["User.Read", "Mail.Read", "offline_access", "(only if you enable sending) Mail.ReadWrite, Mail.Send", "(only if you add the calendar) Calendars.Read"],
    note: "Microsoft has no API to revoke an app's consent. Disconnecting deletes the tokens and synced mail here; to remove the consent too, visit myapps.microsoft.com (or account.live.com/consent/Manage for personal accounts).",
  },
  IMAP: {
    what: "Other providers. Only supported where the provider offers OAuth or app-specific passwords.",
    steps: ["Not built yet. Gmail and Outlook are supported through OAuth. Other providers will only be added where they offer OAuth or app-specific passwords; this app will never ask for your main email password."],
    env: [],
  },
  WHATSAPP: {
    what: "Receive customer messages and send owner-approved replies through Meta's official Cloud API.",
    steps: [
      "Create a Meta Business account and verify the business (needed for production messaging limits and a display name).",
      "In Meta for Developers, create an app of type Business and add the WhatsApp product.",
      "Under WhatsApp > API Setup, add a phone number that isn't used in the WhatsApp app and note its Phone Number ID.",
      "In Business Settings, create a System User, give it the app and WhatsApp account, and generate a permanent token with whatsapp_business_messaging and whatsapp_business_management.",
      `Add the token, the App Secret (App settings > Basic) and a verify token you make up to the server's settings (Environment in your Render service, or server/.env when running locally), then redeploy or restart.`,
      `Under WhatsApp > Configuration, set the webhook URL to ${WEBHOOK} with the same verify token, and subscribe to 'messages'. Meta needs public HTTPS; for local testing use a tunnel such as ngrok or Cloudflare Tunnel.`,
      "Back here, enter the Phone Number ID for the business it belongs to. The app checks it with Meta before saving.",
      "Free-form replies are allowed only within 24 hours of the customer's last message. Messages outside that window need Meta-approved templates, which aren't supported yet.",
    ],
    env: ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_PHONE_NUMBER_ID (optional default)", "WHATSAPP_GRAPH_VERSION (default v23.0)"],
    scopes: ["whatsapp_business_messaging", "whatsapp_business_management"],
    note: "Unofficial WhatsApp Web automation is deliberately not supported: it breaks WhatsApp's terms and risks bans. Webhook calls are verified with your App Secret (X-Hub-Signature-256) and unsigned requests are rejected.",
  },
  OPEN_BANKING: {
    what: "Automatic bank transactions through an FCA-authorised Open Banking provider (e.g. TrueLayer, Plaid, GoCardless Bank Account Data).",
    steps: ["Not built yet: it needs an account with an FCA-authorised provider. Until then, import CSV statements on the Finances page.", "When added, it will be read-only. This app will never initiate payments."],
    env: [],
  },
};

const go = (authUrl: string) => window.location.assign(authUrl);

/** Connect, enable sending, sync and disconnect mailboxes for one provider. */
function EmailConnections({ provider, appConfigured }: { provider: "GOOGLE" | "MICROSOFT"; appConfigured: boolean }) {
  const qc = useQueryClient();
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const accounts = useQuery({ queryKey: ["email-accounts"], queryFn: () => get<{ accounts: EmailAccount[] }>("/email/accounts") });
  const admin = (businesses.data?.businesses ?? []).filter((b) => b.role === "OWNER" || b.role === "ADMIN");
  const [businessId, setBusinessId] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState<EmailAccount | null>(null);
  const slug = provider.toLowerCase();
  const refresh = () => { qc.invalidateQueries({ queryKey: ["email-accounts"] }); qc.invalidateQueries({ queryKey: ["integrations"] }); qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["overview"] }); };

  const connect = useMutation({ mutationFn: () => post<{ authUrl: string }>(`/businesses/${businessId || admin[0]?.id}/email/connect/${slug}`), onSuccess: (d) => go(d.authUrl) });
  const enableSend = useMutation({ mutationFn: (id: string) => post<{ authUrl: string }>(`/email/accounts/${id}/enable-send`), onSuccess: (d) => go(d.authUrl) });
  const sync = useMutation({ mutationFn: (id: string) => post(`/email/accounts/${id}/sync`), onSettled: refresh });
  const enableCalendar = useMutation({ mutationFn: (id: string) => post<{ authUrl: string }>(`/email/accounts/${id}/enable-calendar`), onSuccess: (d) => go(d.authUrl) });
  const disableCalendar = useMutation({ mutationFn: (id: string) => del(`/email/accounts/${id}/calendar`), onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ["calendar"] }); } });
  const disconnect = useMutation({ mutationFn: (id: string) => del<{ revocation: string }>(`/email/accounts/${id}`), onSuccess: () => { setConfirmDisconnect(null); refresh(); } });
  const mine = (accounts.data?.accounts ?? []).filter((a) => a.provider === provider);

  return (
    <div className="mb-5 space-y-3">
      {mine.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {mine.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate font-medium"><BusinessDot color={a.business.brandColor} />{a.address}</p>
                <p className="text-xs text-muted">{a.business.name} · {a.lastSyncAt ? `synced ${relative(a.lastSyncAt)}` : "not synced yet"}{a.syncError && <span className="text-danger"> · {a.syncError}</span>}</p>
                {a.canReadCalendar && <p className="text-xs text-muted">Calendar (read-only) · {a.calendarSyncedAt ? `synced ${relative(a.calendarSyncedAt)}` : "not synced yet"}{a.calendarError && <span className="text-danger"> · {a.calendarError}</span>}</p>}
              </div>
              {a.integration.status === "NEEDS_REAUTH" ? <Badge tone="danger">Reconnect needed</Badge> : <Badge tone={a.canSend ? "success" : "neutral"}>{a.canSend ? "Read + approved send" : "Read-only"}</Badge>}
              <div className="flex flex-wrap gap-1">
                {a.integration.status === "NEEDS_REAUTH" && <Button size="sm" icon={LogIn} loading={connect.isPending} onClick={() => { setBusinessId(a.businessId); post<{ authUrl: string }>(`/businesses/${a.businessId}/email/connect/${slug}`).then((d) => go(d.authUrl)); }}>Reconnect</Button>}
                {!a.canSend && a.integration.status === "CONNECTED" && <Button size="sm" variant="secondary" icon={Send} loading={enableSend.isPending && enableSend.variables === a.id} onClick={() => enableSend.mutate(a.id)}>Enable sending</Button>}
                {a.integration.status === "CONNECTED" && (a.canReadCalendar
                  ? <Button size="sm" variant="ghost" icon={CalendarDays} loading={disableCalendar.isPending && disableCalendar.variables === a.id} onClick={() => disableCalendar.mutate(a.id)}>Stop calendar</Button>
                  : <Button size="sm" variant="secondary" icon={CalendarDays} loading={enableCalendar.isPending && enableCalendar.variables === a.id} onClick={() => enableCalendar.mutate(a.id)}>Add calendar</Button>)}
                <Button size="sm" variant="ghost" icon={RefreshCw} loading={sync.isPending && sync.variables === a.id} onClick={() => sync.mutate(a.id)}>Sync now</Button>
                <Button size="sm" variant="ghost" icon={Unplug} onClick={() => setConfirmDisconnect(a)}>Disconnect</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ErrorText error={connect.error ?? enableSend.error ?? sync.error ?? enableCalendar.error ?? disableCalendar.error} />
      {!appConfigured ? (
        <Alert tone="neutral" title="Add your app credentials to connect">Follow the setup steps below, then restart the server. Nothing can connect until the credentials exist.</Alert>
      ) : admin.length === 0 ? (
        <Alert tone="neutral" title="Create a business first">Mailboxes belong to a business. You need to be its owner or an admin to connect one.</Alert>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">Connect a mailbox for
            <Select value={businessId || admin[0].id} onChange={(e) => setBusinessId(e.target.value)} className="mt-1 w-56 text-[13px]">
              {admin.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </label>
          <Button icon={LogIn} loading={connect.isPending} onClick={() => connect.mutate()}>Connect {provider === "GOOGLE" ? "Gmail" : "Outlook"} (read-only)</Button>
        </div>
      )}
      <Modal open={!!confirmDisconnect} onClose={() => setConfirmDisconnect(null)} title="Disconnect this mailbox?"
        footer={<><Button variant="secondary" onClick={() => setConfirmDisconnect(null)}>Cancel</Button><Button variant="danger" loading={disconnect.isPending} onClick={() => confirmDisconnect && disconnect.mutate(confirmDisconnect.id)}>Disconnect</Button></>}>
        <div className="space-y-2 text-sm">
          <p><strong>{confirmDisconnect?.address}</strong> will be disconnected. Its tokens, synced emails, summaries and pending drafts are deleted from this app. Your mailbox itself isn't touched.</p>
          <p className="text-muted">{provider === "GOOGLE" ? "The app's access is also revoked at Google." : "Microsoft has no revoke API; remove the consent at myapps.microsoft.com if you want to withdraw it there too."}</p>
          <ErrorText error={disconnect.error} />
        </div>
      </Modal>
    </div>
  );
}

interface WaNumber { id: string; phoneNumberId: string; displayPhone: string | null; verifiedName: string | null; isDemo: boolean; businessId: string; business: { name: string; brandColor: string } }

function WhatsAppConnections({ appConfigured, defaultId }: { appConfigured: boolean; defaultId: string }) {
  const qc = useQueryClient();
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const numbers = useQuery({ queryKey: ["wa-numbers"], queryFn: () => get<{ numbers: WaNumber[] }>("/whatsapp/numbers") });
  const admin = (businesses.data?.businesses ?? []).filter((b) => b.role === "OWNER" || b.role === "ADMIN");
  const [businessId, setBusinessId] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState(defaultId);
  const [confirm, setConfirm] = useState<WaNumber | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["wa-numbers"] }); qc.invalidateQueries({ queryKey: ["integrations"] }); qc.invalidateQueries({ queryKey: ["overview"] }); qc.invalidateQueries({ queryKey: ["wa-list"] }); };
  const connect = useMutation({ mutationFn: () => post(`/businesses/${businessId || admin[0]?.id}/whatsapp/numbers`, { phoneNumberId: phoneNumberId.trim() }), onSuccess: () => { setPhoneNumberId(""); refresh(); } });
  const disconnect = useMutation({ mutationFn: (id: string) => del(`/whatsapp/numbers/${id}`), onSuccess: () => { setConfirm(null); refresh(); } });
  const real = (numbers.data?.numbers ?? []).filter((n) => !n.isDemo);
  return (
    <div className="mb-5 space-y-3">
      {real.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {real.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 font-medium"><BusinessDot color={n.business.brandColor} />{n.displayPhone ?? n.phoneNumberId}{n.verifiedName && <span className="font-normal text-muted">· {n.verifiedName}</span>}</p><p className="text-xs text-muted">{n.business.name} · ID {n.phoneNumberId}</p></div>
              <Badge tone="success">Connected</Badge>
              <Button size="sm" variant="ghost" icon={Unplug} onClick={() => setConfirm(n)}>Disconnect</Button>
            </li>
          ))}
        </ul>
      )}
      {!appConfigured ? <Alert tone="neutral" title="Add your WhatsApp settings to connect">Follow the steps below, then restart the server.</Alert>
        : admin.length === 0 ? <Alert tone="neutral" title="Create a business first">You need to be its owner or an admin to connect a number.</Alert>
        : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">Business<Select value={businessId || admin[0].id} onChange={(e) => setBusinessId(e.target.value)} className="mt-1 w-52 text-[13px]">{admin.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></label>
            <label className="text-xs text-muted">Phone Number ID<input value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} inputMode="numeric" placeholder="e.g. 106540352242922" className="mt-1 block h-9 w-56 rounded-lg border border-border bg-surface px-3 text-[13px] text-text" /></label>
            <Button icon={MessageCircle} loading={connect.isPending} disabled={!phoneNumberId.trim()} onClick={() => connect.mutate()}>Connect number</Button>
          </div>
        )}
      <ErrorText error={connect.error} />
      <p className="text-xs text-muted">Webhook URL for Meta: <code className="rounded bg-surface px-1">{WEBHOOK}</code></p>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Disconnect this number?"
        footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" loading={disconnect.isPending} onClick={() => confirm && disconnect.mutate(confirm.id)}>Disconnect</Button></>}>
        <div className="space-y-2 text-sm"><p>Messages to <strong>{confirm?.displayPhone}</strong> will stop arriving here, and its conversations and pending replies are deleted from this app. Nothing changes in your Meta account; remove the webhook there too if you're stopping for good.</p><ErrorText error={disconnect.error} /></div>
      </Modal>
    </div>
  );
}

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
                  : i.connectFlowAvailable ? <Badge tone={i.appConfigured ? "accent" : "neutral"}>{i.appConfigured ? "Ready to connect" : "Needs app credentials"}</Badge>
                  : <Badge>Not built yet</Badge>}
                <ChevronDown className={cn("size-4 shrink-0 text-muted transition", isOpen && "rotate-180")} />
              </button>
              {isOpen && g && (
                <div className="border-t border-border bg-surface-2/40 px-5 py-4 text-[13px] animate-in">
                  {(i.provider === "GOOGLE" || i.provider === "MICROSOFT") && <EmailConnections provider={i.provider} appConfigured={i.appConfigured} />}
                  {i.provider === "WHATSAPP" && <WhatsAppConnections appConfigured={i.appConfigured} defaultId={i.defaultPhoneNumberId ?? ""} />}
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
