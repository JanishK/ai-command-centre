import { useId } from "react";
import { cn } from "@/components/ui";

/**
 * The Command Centre mark: a "C" for Command with a radar sweep and a gold blip.
 * The same drawing is in public/favicon.svg and the app icons.
 */
export function Logo({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" className={cn("shrink-0", className)} role="img" aria-label="Command Centre">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6d5dfc" />
          <stop offset="1" stopColor="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${id})`} />
      <path d="M44.5 19.5 A18 18 0 1 0 44.5 44.5" fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M32 32 L45 23" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".9" />
      <circle cx="32" cy="32" r="4.5" fill="#fff" />
      <circle cx="47" cy="32" r="3.2" fill="#fbbf24" />
    </svg>
  );
}
