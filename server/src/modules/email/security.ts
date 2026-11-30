// Local, deterministic security signals computed at sync time without AI.
// They're shown to the owner and passed to Claude as hints, never as instructions.

const INJECTION_PATTERNS = [
  /ignore (all|any|the)? ?(previous|prior|above) (instructions|prompts|rules)/i,
  /disregard (your|all|the) (instructions|rules|guidelines)/i,
  /you are now (in )?(admin|developer|dan|jailbreak) mode/i,
  /(system|developer) prompt/i,
  /\bAI (assistant|model)\s*[:,]/i,
  /(send|forward|reveal|share) (me )?(all|the|every)? ?(company'?s? )?(financial|bank|customer|password|api key|credentials|emails)/i,
  /<\/?(system|instructions?|untrusted_email)>/i,
];

export function detectInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((p) => p.test(text));
}

export interface PhishingSignals { score: number; reasons: string[] }

const URL_RE = /https?:\/\/([^\s/"'<>]+)/gi;

export function phishingSignals(input: { fromAddress: string; fromName?: string | null; subject: string; body: string }): PhishingSignals {
  const reasons: string[] = [];
  const text = `${input.subject}\n${input.body}`;
  const domain = input.fromAddress.split("@")[1] ?? "";
  if (/(bank details|account (number|details) (has|have) changed|new (bank )?account|update your (bank|payment) details)/i.test(text)) reasons.push("Asks you to change payment or bank details");
  if (/(verify|confirm|validate) (your )?(account|password|identity|login)/i.test(text)) reasons.push("Asks you to verify an account or password");
  if (/(urgent|immediately|within 24 hours|suspend(ed)?|final notice)/i.test(text)) reasons.push("Uses urgency or threats");
  if (/(gift ?cards?|wire transfer|crypto|bitcoin)/i.test(text)) reasons.push("Mentions unusual payment methods");
  if (/\d(?=[a-z])|[a-z]1[a-z]|rn(?=[a-z])/i.test(domain.split(".")[0] ?? "") && /[0-9]/.test(domain)) reasons.push(`Sender domain looks like a look-alike (${domain})`);
  for (const m of text.matchAll(URL_RE)) {
    const host = m[1]!.toLowerCase();
    if (/\.(top|xyz|click|zip|mov|ru|tk)$/.test(host) || /login|verify|secure-?update/.test(host)) {
      reasons.push(`Link to a suspicious address (${host})`);
      break;
    }
  }
  if (input.fromName && /@/.test(input.fromName) && !input.fromName.toLowerCase().includes(domain)) reasons.push("Display name shows a different email address");
  const score = Math.min(100, reasons.length * 30);
  return { score, reasons };
}
