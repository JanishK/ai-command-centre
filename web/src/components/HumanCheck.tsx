import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";

declare global {
  interface Window { turnstile?: { render: (el: HTMLElement, opts: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id: string) => void } }
}

/** Hidden honeypot field: people never see it, form-filling bots do. */
export function Honeypot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
      <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} /></label>
    </div>
  );
}

let scriptPromise: Promise<void> | null = null;
function loadTurnstile() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true; s.onload = () => resolve(); s.onerror = () => reject(new Error("Couldn't load the human check"));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/** Cloudflare Turnstile, shown only when the server has it configured. Calls onToken with a fresh token (or "" when expired). */
export function Turnstile({ onToken, resetKey }: { onToken: (t: string) => void; resetKey?: unknown }) {
  const cfg = useQuery({ queryKey: ["auth-config"], queryFn: () => get<{ turnstileSiteKey: string | null }>("/auth/config"), staleTime: Infinity });
  const el = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const siteKey = cfg.data?.turnstileSiteKey;
  useEffect(() => {
    if (!siteKey || !el.current) return;
    let cancelled = false;
    loadTurnstile().then(() => {
      if (cancelled || !el.current || !window.turnstile) return;
      id.current = window.turnstile.render(el.current, { sitekey: siteKey, callback: onToken, "expired-callback": () => onToken(""), "error-callback": () => onToken("") });
    }).catch((e: Error) => setError(e.message));
    return () => { cancelled = true; if (id.current && window.turnstile) window.turnstile.remove(id.current); id.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);
  // A token is single use: get a new one after each failed attempt.
  useEffect(() => { if (id.current && window.turnstile) { window.turnstile.reset(id.current); onToken(""); } }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!siteKey) return null;
  return <div>{error ? <p className="text-xs text-danger">{error}</p> : <div ref={el} />}</div>;
}

export const useHumanCheckRequired = () => !!useQuery({ queryKey: ["auth-config"], queryFn: () => get<{ turnstileSiteKey: string | null }>("/auth/config"), staleTime: Infinity }).data?.turnstileSiteKey;
