import { useLocation, useNavigate } from "react-router";
import { ArrowLeft, LayoutDashboard } from "lucide-react";
import { Button } from "@/components/ui";

/**
 * Shown for any address inside the app that doesn't exist. The animation is a
 * radar sweeping for the missing page. It's all CSS classes and SVG attributes
 * (no inline styles, so it works under the strict CSP) and stops when the
 * person has asked their system for reduced motion.
 */
export function NotFoundPage() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return (
    <div className="grid min-h-full place-items-center px-4 py-12">
      <div className="w-full max-w-md text-center animate-in">
        <div className="relative mx-auto mb-8 size-56" aria-hidden="true">
          <svg viewBox="0 0 200 200" className="size-full text-accent">
            <defs>
              <linearGradient id="nf-sweep" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="currentColor" stopOpacity="0" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0.35" />
              </linearGradient>
            </defs>
            <circle cx="100" cy="100" r="92" className="fill-accent-soft stroke-border" strokeWidth="1" />
            <circle cx="100" cy="100" r="64" fill="none" className="stroke-border" strokeWidth="1" />
            <circle cx="100" cy="100" r="36" fill="none" className="stroke-border" strokeWidth="1" />
            <line x1="8" y1="100" x2="192" y2="100" className="stroke-border" strokeWidth="1" />
            <line x1="100" y1="8" x2="100" y2="192" className="stroke-border" strokeWidth="1" />
            <circle cx="100" cy="100" r="36" fill="none" stroke="currentColor" strokeWidth="2" className="nf-ping" />
            <g className="nf-sweep">
              <path d="M100 100 L100 8 A92 92 0 0 0 20.3 54 Z" fill="url(#nf-sweep)" />
              <line x1="100" y1="100" x2="100" y2="8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </g>
            <circle cx="148" cy="62" r="5" className="fill-warning nf-blip" />
            <circle cx="62" cy="138" r="4" className="fill-muted nf-blip nf-blip-late" />
            <circle cx="100" cy="100" r="5" fill="currentColor" />
          </svg>
          <span className="nf-float absolute -right-2 top-6 rounded-lg border border-border bg-surface px-2 py-1 font-mono text-xs text-muted shadow-card">?</span>
        </div>

        <p className="text-sm font-semibold tracking-widest text-accent">ERROR 404</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">This page isn't on the radar</h1>
        <p className="mt-3 text-sm text-muted">
          We looked everywhere for <code className="break-all rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-text">{pathname}</code> but couldn't find it. The link may be old, or the address may have a typo.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-2 sm:flex-row">
          <Button icon={LayoutDashboard} onClick={() => navigate("/")}>Back to Overview</Button>
          <Button variant="secondary" icon={ArrowLeft} onClick={() => navigate(-1)}>Go back</Button>
        </div>
      </div>
    </div>
  );
}
