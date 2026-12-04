import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Fingerprint, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { browserSupportsWebAuthn, startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { post } from "@/lib/api";
import { useMe } from "@/hooks/useAuth";
import { Honeypot, Turnstile, useHumanCheckRequired } from "@/components/HumanCheck";
import { Button, ErrorText, Field, Input, cn } from "@/components/ui";

function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <div className="flex flex-col justify-center px-4 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm animate-in">
          <div className="mb-8 flex items-center gap-2.5">
            <div className="grid size-8 place-items-center rounded-lg bg-accent text-accent-fg"><Check className="size-4" strokeWidth={3} /></div>
            <span className="font-semibold tracking-tight">Command Centre</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-6 text-center text-sm text-muted">{footer}</div>
        </div>
      </div>
      <div className="hidden border-l border-border bg-surface lg:flex lg:flex-col lg:justify-center lg:px-16">
        <div className="max-w-md">
          <p className="text-[13px] font-medium uppercase tracking-wider text-accent">Your business operating system</p>
          <h2 className="mt-3 text-3xl font-semibold leading-tight tracking-tight">Every business, inbox and number in one calm place.</h2>
          <ul className="mt-8 space-y-4 text-sm text-muted">
            {[
              [ShieldCheck, "Security first: two-factor sign-in, encrypted secrets, full audit trail."],
              [Lock, "Each business's data is isolated. Nothing is shared unless you allow it."],
              [KeyRound, "Claude drafts and suggests. You approve anything that leaves the building."],
            ].map(([Icon, text], i) => {
              const I = Icon as typeof ShieldCheck;
              return <li key={i} className="flex gap-3"><I className="mt-0.5 size-4 shrink-0 text-text" /><span>{text as string}</span></li>;
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

export const pendingInvite = () => { try { return sessionStorage.getItem("pendingInvite"); } catch { return null; } };
// A cancelled browser prompt isn't an error worth a red message.
const passkeyError = (e: unknown) => (e instanceof Error && e.name === "NotAllowedError" ? new Error("The passkey prompt was cancelled or timed out. Try again, or use your authenticator code.") : e);

export function LoginPage() {
  const { data } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState<"password" | "mfa">(data?.mfaRequired ? "mfa" : "password");
  const [hasPasskey, setHasPasskey] = useState(!!data?.passkeyAvailable);
  const [useRecovery, setUseRecovery] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", code: "", recoveryCode: "" });
  const [human, setHuman] = useState({ website: "", turnstileToken: "" });
  const needsCheck = useHumanCheckRequired();

  const done = async () => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    navigate(pendingInvite() ? "/invite" : "/", { replace: true });
  };
  const login = useMutation({
    mutationFn: () => post<{ mfaRequired?: boolean; passkeyAvailable?: boolean }>("/auth/login", { email: form.email, password: form.password, ...human }),
    onSuccess: (r) => { if (r.mfaRequired) { setHasPasskey(!!r.passkeyAvailable); setStep("mfa"); } else done(); },
  });
  const verify = useMutation({
    mutationFn: () => post("/auth/mfa/verify", useRecovery ? { recoveryCode: form.recoveryCode } : { code: form.code }),
    onSuccess: done,
  });
  // Passkey: the server issues a single-use challenge, the browser asks the
  // authenticator (Face ID, Touch ID, Windows Hello, a security key) to sign it.
  const passkey = useMutation({
    mutationFn: async () => {
      const { options } = await post<{ options: PublicKeyCredentialRequestOptionsJSON }>("/auth/mfa/passkey/options");
      const response = await startAuthentication({ optionsJSON: options });
      return post("/auth/mfa/passkey/verify", { response });
    },
    onSuccess: done,
  });

  if (data?.user) return <Navigate to={pendingInvite() ? "/invite" : "/"} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    (step === "password" ? login : verify).mutate();
  };

  return (
    <AuthLayout
      title={step === "password" ? "Sign in" : "Two-factor verification"}
      subtitle={step === "password" ? "Welcome back. Sign in to your command centre." : useRecovery ? "Enter one of your saved recovery codes. Each code works once." : "Enter the 6-digit code from your authenticator app."}
      footer={step === "password" ? <>New here? <Link to="/register" className="font-medium text-text hover:underline">Create an account</Link></> : <button className="font-medium text-text hover:underline" onClick={() => setUseRecovery((v) => !v)}>{useRecovery ? "Use authenticator code instead" : "Use a recovery code"}</button>}
    >
      <form onSubmit={submit} className="space-y-4">
        {step === "password" ? (
          <>
            <Field label="Email"><Input type="email" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoFocus /></Field>
            <Field label="Password"><Input type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
            <Honeypot value={human.website} onChange={(website) => setHuman((h) => ({ ...h, website }))} />
            <Turnstile onToken={(turnstileToken) => setHuman((h) => ({ ...h, turnstileToken }))} resetKey={login.failureCount} />
          </>
        ) : useRecovery ? (
          <Field label="Recovery code"><Input autoComplete="one-time-code" placeholder="XXXXX-XXXXX" required value={form.recoveryCode} onChange={(e) => setForm({ ...form, recoveryCode: e.target.value })} autoFocus /></Field>
        ) : (
          <Field label="Authentication code">
            <Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} placeholder="123456" required className="text-center text-lg tracking-[0.4em] tabular" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\D/g, "") })} autoFocus />
          </Field>
        )}
        <ErrorText error={login.error ?? verify.error ?? passkeyError(passkey.error)} />
        <Button type="submit" className="w-full" disabled={step === "password" && needsCheck && !human.turnstileToken} loading={login.isPending || verify.isPending}>{step === "password" ? "Sign in" : "Verify"}</Button>
        {step === "mfa" && hasPasskey && browserSupportsWebAuthn() && (
          <Button type="button" variant="secondary" icon={Fingerprint} className="w-full" loading={passkey.isPending} onClick={() => passkey.mutate()}>Use a passkey instead</Button>
        )}
      </form>
    </AuthLayout>
  );
}

const RULES: [string, (pw: string) => boolean][] = [
  ["At least 12 characters", (p) => p.length >= 12],
  ["Three of: lowercase, uppercase, number, symbol", (p) => [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length >= 3],
];

export function RegisterPage() {
  const { data } = useMe();
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [human, setHuman] = useState({ website: "", turnstileToken: "" });
  const needsCheck = useHumanCheckRequired();
  const [registered, setRegistered] = useState(false);
  const register = useMutation({
    mutationFn: () => post("/auth/register", { ...form, ...human }),
    onSuccess: async () => {
      setRegistered(true);
      await qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  // New accounts go straight to two-factor setup.
  if (data?.user) return <Navigate to={pendingInvite() ? "/invite" : registered ? "/security?setup=mfa" : "/"} replace />;
  return (
    <AuthLayout title="Create your account" subtitle="You'll set up two-factor authentication straight after." footer={<>Already have an account? <Link to="/login" className="font-medium text-text hover:underline">Sign in</Link></>}>
      <form onSubmit={(e) => { e.preventDefault(); register.mutate(); }} className="space-y-4">
        <Field label="Your name"><Input autoComplete="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></Field>
        <Field label="Email"><Input type="email" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Password">
          <Input type="password" autoComplete="new-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <ul className="space-y-1">
          {RULES.map(([label, test]) => (
            <li key={label} className={cn("flex items-center gap-2 text-xs", test(form.password) ? "text-success" : "text-muted")}>
              <Check className={cn("size-3.5", !test(form.password) && "opacity-30")} />{label}
            </li>
          ))}
        </ul>
        <ErrorText error={register.error} />
        <Honeypot value={human.website} onChange={(website) => setHuman((h) => ({ ...h, website }))} />
        <Turnstile onToken={(turnstileToken) => setHuman((h) => ({ ...h, turnstileToken }))} resetKey={register.failureCount} />
        <Button type="submit" className="w-full" disabled={needsCheck && !human.turnstileToken} loading={register.isPending}>Create account</Button>
      </form>
    </AuthLayout>
  );
}

