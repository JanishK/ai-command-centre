// Minimal, safe Markdown rendering: headings, bullets, bold. Model output is
// rendered as React text nodes (never innerHTML), so it can't inject markup.
export function Markdownish({ text }: { text: string }) {
  const lines = text.split("\n");
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part));
  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed">
      {lines.map((l, i) => {
        if (/^#{1,6}\s/.test(l)) return <h4 key={i} className="pt-2 text-[13px] font-semibold uppercase tracking-wide text-muted">{l.replace(/^#+\s/, "")}</h4>;
        if (/^\s*[-*]\s/.test(l)) return <p key={i} className="flex gap-2 pl-1"><span className="text-muted">•</span><span>{bold(l.replace(/^\s*[-*]\s/, ""))}</span></p>;
        if (!l.trim()) return null;
        return <p key={i}>{bold(l)}</p>;
      })}
    </div>
  );
}

