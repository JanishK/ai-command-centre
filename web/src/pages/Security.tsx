import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Fingerprint, FlaskConical, KeyRound, LogOut, Monitor, Plus, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { browserSupportsWebAuthn, startRegistration, type PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { del, get, post } from "@/lib/api";
import { dateTime, relative } from "@/lib/format";
import { useMe } from "@/hooks/useAuth";
import { Alert, Badge, Button, Card, CardHeader, ErrorText, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const download = () => {
    const blob = new Blob([`Command Centre recovery codes\nEach code works once. Store them somewhere safe.\n\n${codes.join("\n")}\n`], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "command-centre-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-4">
      <Alert tone="warning" title="Save these recovery codes now">They're shown once. Each one lets you sign in if you lose your phone, and works only once.</Alert>
      <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-4 font-mono text-sm tabular">{codes.map((c) => <span key={c}>{c}</span>)}</div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" icon={Download} onClick={download}>Download</Button>
        <Button onClick={onDone}>I've saved them</Button>
      </div>
    </div>
  );
}

function MfaCard() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [params] = useSearchParams();
  const [modal, setModal] = useState<null | "setup" | "disable" | "regen">(params.get("setup") === "mfa" && !me?.user?.mfaEnabled ? "setup" : null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const setup = useMutation({ mutationFn: () => post<{ secret: string; qrDataUrl: string }>("/auth/mfa/setup", { password }) });
  const enable = useMutation({ mutationFn: () => post<{ recoveryCodes: string[] }>("/auth/mfa/enable", { code }), onSuccess: (r) => { setCodes(r.recoveryCodes); qc.invalidateQueries({ queryKey: ["me"] }); } });
  const disable = useMutation({ mutationFn: () => post("/auth/mfa/disable", { password, code }), onSuccess: () => { close(); qc.invalidateQueries({ queryKey: ["me"] }); } });
  const regen = useMutation({ mutationFn: () => post<{ recoveryCodes: string[] }>("/auth/mfa/recovery-codes", { password, code }), onSuccess: (r) => setCodes(r.recoveryCodes) });
  const close = () => { setModal(null); setPassword(""); setCode(""); setCodes(null); setup.reset(); enable.reset(); disable.reset(); regen.reset(); };
  const on = me?.user?.mfaEnabled;

  return (
    <Card>
      <CardHeader icon={on ? ShieldCheck : ShieldOff} title="Two-factor authentication" description="A code from an authenticator app (Google Authenticator, 1Password, Microsoft Authenticator) on every sign-in."
        action={on ? <Badge tone="success">On</Badge> : <Badge tone="danger">Off</Badge>} />
      <div className="flex flex-wrap gap-2 px-5 pb-5">
        {on ? (
          <>
            <Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setModal("regen")}>New recovery codes</Button>
            <Button size="sm" variant="ghost" onClick={() => setModal("disable")}>Turn off</Button>
          </>
        ) : <Button size="sm" icon={ShieldCheck} onClick={() => setModal("setup")}>Set up two-factor</Button>}
      </div>

      <Modal open={modal === "setup"} onClose={close} title="Set up two-factor authentication">
        {codes ? <RecoveryCodes codes={codes} onDone={close} /> : !setup.data ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setup.mutate(); }}>
            <p className="text-sm text-muted">Confirm your password to begin.</p>
            <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></Field>
            <ErrorText error={setup.error} />
            <div className="flex justify-end"><Button type="submit" loading={setup.isPending}>Continue</Button></div>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); enable.mutate(); }}>
            <p className="text-sm text-muted">1. Scan this QR code with your authenticator app.</p>
            <img src={setup.data.qrDataUrl} alt="QR code for your authenticator app" className="mx-auto size-48 rounded-lg bg-white p-2" />
            <details className="text-xs text-muted"><summary className="cursor-pointer">Can't scan? Enter this key manually</summary><code className="mt-2 block break-all rounded bg-surface-2 p-2 text-text">{setup.data.secret}</code></details>
            <p className="text-sm text-muted">2. Enter the 6-digit code it shows.</p>
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" className="text-center text-lg tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus />
            <ErrorText error={enable.error} />
            <div className="flex justify-end"><Button type="submit" loading={enable.isPending} disabled={code.length !== 6}>Turn on</Button></div>
          </form>
        )}
      </Modal>

      <Modal open={modal === "disable" || modal === "regen"} onClose={close} title={modal === "disable" ? "Turn off two-factor?" : "Generate new recovery codes"}>
        {codes ? <RecoveryCodes codes={codes} onDone={close} /> : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); (modal === "disable" ? disable : regen).mutate(); }}>
            {modal === "disable" ? <Alert tone="danger" title="Your account will be protected by your password only." /> : <p className="text-sm text-muted">Your old recovery codes will stop working.</p>}
            <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></Field>
            <Field label="Authenticator code"><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required /></Field>
            <ErrorText error={disable.error ?? regen.error} />
            <div className="flex justify-end"><Button type="submit" variant={modal === "disable" ? "danger" : "primary"} loading={disable.isPending || regen.isPending}>{modal === "disable" ? "Turn off" : "Generate"}</Button></div>
          </form>
        )}
      </Modal>
    </Card>
  );
}

interface PasskeyRow { id: string; label: string; createdAt: string; lastUsedAt: string | null }
function PasskeysCard() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const mfaOn = !!me?.user?.mfaEnabled;
  const q = useQuery({ queryKey: ["passkeys"], queryFn: () => get<{ passkeys: PasskeyRow[] }>("/auth/passkeys"), enabled: mfaOn });
  const [modal, setModal] = useState<null | { mode: "add" } | { mode: "remove"; pk: PasskeyRow }>(null);
  const [password, setPassword] = useState("");
  const [label, setLabel] = useState("");
  const close = () => { setModal(null); setPassword(""); setLabel(""); add.reset(); remove.reset(); };
  const add = useMutation({
    mutationFn: async () => {
      const { options } = await post<{ options: PublicKeyCredentialCreationOptionsJSON }>("/auth/passkeys/register/options", { password });
      const response = await startRegistration({ optionsJSON: options });
      return post("/auth/passkeys/register/verify", { response, label: label.trim() || undefined });
    },
    onSuccess: () => { close(); qc.invalidateQueries({ queryKey: ["passkeys"] }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/auth/passkeys/${id}`, { password }),
    onSuccess: () => { close(); qc.invalidateQueries({ queryKey: ["passkeys"] }); },
  });
  const supported = browserSupportsWebAuthn();
  const addError = add.error instanceof Error && add.error.name === "NotAllowedError" ? new Error("The passkey prompt was cancelled or timed out.") : add.error;
  return (
    <Card>
      <CardHeader icon={Fingerprint} title="Passkeys" description="Use Face ID, Touch ID, Windows Hello or a security key instead of typing a code. Passkeys can't be phished."
        action={mfaOn && supported ? <Button size="sm" variant="secondary" icon={Plus} onClick={() => setModal({ mode: "add" })}>Add</Button> : undefined} />
      {!mfaOn ? <p className="px-5 pb-5 text-sm text-muted">Turn on two-factor authentication with an authenticator app first. Passkeys are then an extra way to complete sign-in.</p>
        : !supported ? <p className="px-5 pb-5 text-sm text-muted">This browser doesn't support passkeys.</p>
        : q.isLoading ? <div className="px-5 pb-5"><Skeleton className="h-10" /></div>
        : !q.data?.passkeys.length ? <p className="px-5 pb-5 text-sm text-muted">No passkeys yet.</p>
        : (
          <ul className="divide-y divide-border border-t border-border">
            {q.data.passkeys.map((pk) => (
              <li key={pk.id} className="flex items-center gap-3 px-5 py-3">
                <Fingerprint className="size-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{pk.label}</p>
                  <p className="text-xs text-muted">Added {dateTime(pk.createdAt)} · {pk.lastUsedAt ? `last used ${relative(pk.lastUsedAt)}` : "not used yet"}</p>
                </div>
                <Button size="sm" variant="ghost" aria-label={`Remove ${pk.label}`} onClick={() => setModal({ mode: "remove", pk })}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
      <Modal open={!!modal} onClose={close} title={modal?.mode === "remove" ? `Remove "${modal.pk.label}"?` : "Add a passkey"}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (modal?.mode === "remove") remove.mutate(modal.pk.id); else add.mutate(); }}>
          {modal?.mode === "add" && <>
            <p className="text-sm text-muted">Your browser will ask you to confirm with your device. The private key never leaves it.</p>
            <Field label="Name" hint="So you can tell your passkeys apart, e.g. Work laptop."><Input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder="Passkey" /></Field>
          </>}
          <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></Field>
          <ErrorText error={modal?.mode === "remove" ? remove.error : addError} />
          <div className="flex justify-end"><Button type="submit" variant={modal?.mode === "remove" ? "danger" : "primary"} loading={add.isPending || remove.isPending}>{modal?.mode === "remove" ? "Remove" : "Continue"}</Button></div>
        </form>
      </Modal>
    </Card>
  );
}

function PasswordCard() {
  const [v, setV] = useState({ currentPassword: "", newPassword: "" });
  const m = useMutation({ mutationFn: () => post("/auth/password", v), onSuccess: () => setV({ currentPassword: "", newPassword: "" }) });
  return (
    <Card>
      <CardHeader icon={KeyRound} title="Password" description="Changing it signs out every other device." />
      <form className="space-y-3 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <Field label="Current password"><Input type="password" autoComplete="current-password" value={v.currentPassword} onChange={(e) => setV({ ...v, currentPassword: e.target.value })} required /></Field>
        <Field label="New password" hint="At least 12 characters, mixing three of: lowercase, uppercase, numbers, symbols."><Input type="password" autoComplete="new-password" value={v.newPassword} onChange={(e) => setV({ ...v, newPassword: e.target.value })} required /></Field>
        <ErrorText error={m.error} />
        {m.isSuccess && <Alert tone="success" title="Password changed. Other devices have been signed out." />}
        <div className="flex justify-end"><Button type="submit" size="sm" loading={m.isPending}>Change password</Button></div>
      </form>
    </Card>
  );
}

interface SessionRow { id: string; deviceLabel: string | null; ipAddress: string | null; createdAt: string; lastSeenAt: string; current: boolean }
function SessionsCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => get<{ sessions: SessionRow[] }>("/security/sessions") });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/security/sessions/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }) });
  const others = useMutation({ mutationFn: () => post("/security/sessions/revoke-others"), onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }) });
  return (
    <Card>
      <CardHeader icon={Monitor} title="Signed-in devices" description="Sessions end after 30 minutes idle or 12 hours in total."
        action={(q.data?.sessions.length ?? 0) > 1 && <Button size="sm" variant="secondary" icon={LogOut} loading={others.isPending} onClick={() => others.mutate()}>Sign out others</Button>} />
      <ul className="divide-y divide-border px-5 pb-3">
        {q.isLoading && <Skeleton className="my-3 h-10" />}
        {q.data?.sessions.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[13.5px] font-medium">{s.deviceLabel ?? "Unknown device"} {s.current && <Badge tone="accent">This device</Badge>}</p>
              <p className="text-xs text-muted">{s.ipAddress} · Signed in {dateTime(s.createdAt)} · Active {relative(s.lastSeenAt)}</p>
            </div>
            {!s.current && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function HistoryCard() {
  const q = useQuery({ queryKey: ["login-history"], queryFn: () => get<{ events: { id: string; success: boolean; reason: string | null; ipAddress: string | null; suspicious: boolean; createdAt: string }[] }>("/security/login-history") });
  const audit = useQuery({ queryKey: ["audit"], queryFn: () => get<{ entries: { id: string; action: string; ipAddress: string | null; createdAt: string; business: { name: string } | null }[] }>("/security/audit-log") });
  const [tab, setTab] = useState<"logins" | "audit">("logins");
  const reasonLabel: Record<string, string> = { ok: "Signed in", ok_totp: "Signed in with 2FA", ok_recovery_code: "Signed in with recovery code", registered: "Account created", bad_password: "Wrong password", locked: "Blocked: account locked", mfa_failed: "Wrong 2FA code", password_ok_mfa_pending: "Password accepted, awaiting 2FA" };
  return (
    <Card>
      <CardHeader title="Activity" action={
        <div className="flex rounded-lg bg-surface-2 p-0.5 text-xs">
          {(["logins", "audit"] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-md px-2.5 py-1 ${tab === t ? "bg-surface font-medium shadow-card" : "text-muted"}`}>{t === "logins" ? "Sign-ins" : "Audit log"}</button>)}
        </div>
      } />
      <div className="max-h-80 overflow-y-auto px-5 pb-4">
        {tab === "logins" ? (
          <ul className="divide-y divide-border">
            {q.data?.events.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                <span className="flex items-center gap-2 text-[13px]"><span className={`size-1.5 rounded-full ${e.success ? "bg-success" : "bg-danger"}`} />{reasonLabel[e.reason ?? ""] ?? e.reason}{e.suspicious && <Badge tone="warning">New device</Badge>}</span>
                <span className="text-xs text-muted tabular">{e.ipAddress} · {dateTime(e.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="divide-y divide-border">
            {audit.data?.entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-[13px]"><code className="text-xs">{e.action}</code>{e.business && <span className="text-muted"> · {e.business.name}</span>}</span>
                <span className="text-xs text-muted tabular">{dateTime(e.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function DemoCard() {
  const qc = useQueryClient();
  const load = useMutation({ mutationFn: () => post<{ message: string }>("/demo"), onSuccess: () => qc.invalidateQueries() });
  const clear = useMutation({ mutationFn: () => del<{ removed: number }>("/demo"), onSuccess: () => qc.invalidateQueries() });
  return (
    <Card id="demo">
      <CardHeader icon={FlaskConical} title="Demo mode" description="Three fictional businesses with six months of sample data, clearly labelled Demo everywhere." />
      <div className="space-y-3 px-5 pb-5">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" loading={load.isPending} onClick={() => load.mutate()}>Load demo data</Button>
          <Button size="sm" variant="ghost" icon={Trash2} loading={clear.isPending} onClick={() => clear.mutate()}>Remove demo data</Button>
        </div>
        {load.data && <Alert tone="success" title={load.data.message} />}
        {clear.data && <Alert tone="success" title={`Removed ${clear.data.removed} demo business${clear.data.removed === 1 ? "" : "es"}.`} />}
        <ErrorText error={load.error ?? clear.error} />
      </div>
    </Card>
  );
}

function PrivacyCard() {
  const { data: me } = useMe();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ password: "", code: "", confirm: "" });
  const remove = useMutation({ mutationFn: () => post("/security/delete-account", v), onSuccess: () => window.location.assign("/login") });
  return (
    <Card>
      <CardHeader title="Your data" description="Designed with UK GDPR in mind. Your business data is never used to train AI models." />
      <div className="flex flex-wrap gap-2 px-5 pb-5">
        <a href="/api/security/export" download><Button size="sm" variant="secondary" icon={Download} type="button">Export my data</Button></a>
        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setOpen(true)} className="text-danger hover:text-danger">Delete account</Button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Delete your account?">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); remove.mutate(); }}>
          <Alert tone="danger" title="This can't be undone">Your account is deleted, along with every business where you're the only owner and all of its data.</Alert>
          <Field label="Password"><Input type="password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} required /></Field>
          {me?.user?.mfaEnabled && <Field label="Authenticator code"><Input inputMode="numeric" maxLength={6} value={v.code} onChange={(e) => setV({ ...v, code: e.target.value.replace(/\D/g, "") })} required /></Field>}
          <Field label='Type "DELETE" to confirm'><Input value={v.confirm} onChange={(e) => setV({ ...v, confirm: e.target.value })} required /></Field>
          <ErrorText error={remove.error} />
          <div className="flex justify-end"><Button type="submit" variant="danger" disabled={v.confirm !== "DELETE"} loading={remove.isPending}>Delete account</Button></div>
        </form>
      </Modal>
    </Card>
  );
}

export function SecurityPage() {
  const { hash } = useLocation();
  useEffect(() => { if (hash) document.querySelector(hash)?.scrollIntoView({ behavior: "smooth" }); }, [hash]);
  return (
    <>
      <PageHeader title="Security & Settings" description="Protect your account and control your data." />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-5"><MfaCard /><PasskeysCard /><SessionsCard /><DemoCard /></div>
        <div className="space-y-5"><PasswordCard /><HistoryCard /><PrivacyCard /></div>
      </div>
    </>
  );
}
