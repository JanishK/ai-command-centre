import { createHash } from "node:crypto";
import { z } from "zod";

// Bank statement CSV import. Banks export CSVs in many shapes, so the server
// guesses a column mapping, the owner confirms or changes it, and only then
// are rows written. Nothing here talks to a bank.

export const MAX_ROWS = 5000;

/** RFC 4180 parser: quoted fields, escaped quotes, CRLF/LF, BOM. Auto-detects , ; or tab. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const delim = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delim) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row.map((f) => f.trim()));
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row.map((f) => f.trim()));
  return rows;
}

export const Mapping = z.object({
  date: z.number().int().min(0),
  description: z.number().int().min(0),
  // Either one signed amount column, or separate money-out / money-in columns.
  amount: z.number().int().min(0).optional(),
  moneyOut: z.number().int().min(0).optional(),
  moneyIn: z.number().int().min(0).optional(),
  counterparty: z.number().int().min(0).optional(),
  dateFormat: z.enum(["DMY", "MDY", "YMD"]).default("DMY"),
  // Some banks show money out as positive numbers in a single column.
  invertAmount: z.boolean().default(false),
}).refine((m) => m.amount !== undefined || m.moneyOut !== undefined || m.moneyIn !== undefined, { message: "Choose an amount column, or money in / money out columns" });
export type Mapping = z.infer<typeof Mapping>;

const find = (header: string[], ...patterns: RegExp[]) => {
  for (const p of patterns) { const i = header.findIndex((h) => p.test(h)); if (i >= 0) return i; }
  return undefined;
};

/** Guesses the mapping from the header row. The owner can change it before importing. */
export function guessMapping(header: string[], sample: string[][]): Partial<Mapping> {
  const h = header.map((x) => x.toLowerCase());
  const date = find(h, /^(transaction |posting |value )?date$/, /date/);
  const description = find(h, /^description$/, /description|details|narrative|memo|reference|payee/);
  const counterparty = find(h, /^(payee|merchant|counterparty|name)$/);
  const moneyOut = find(h, /paid out|money out|debit|withdrawal|^out$/);
  const moneyIn = find(h, /paid in|money in|credit|deposit|^in$/);
  const amount = moneyOut === undefined && moneyIn === undefined ? find(h, /^amount$/, /amount|value/) : undefined;
  const dates = date === undefined ? [] : sample.map((r) => r[date] ?? "");
  const dateFormat: Mapping["dateFormat"] = dates.some((d) => /^\d{4}-\d{1,2}-\d{1,2}/.test(d)) ? "YMD" : dates.some((d) => { const m = d.match(/^(\d{1,2})[/.-](\d{1,2})/); return !!m && Number(m[2]) > 12; }) ? "MDY" : "DMY";
  return { date, description, counterparty: counterparty !== description ? counterparty : undefined, amount, moneyOut, moneyIn, dateFormat, invertAmount: false };
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

export function parseDate(raw: string, format: Mapping["dateFormat"]): Date | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  const named = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})$/);
  const parts = s.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})/);
  if (named) { d = Number(named[1]); m = MONTHS[named[2]!.toLowerCase()] ?? 0; y = Number(named[3]); }
  else if (parts) {
    const [a, b, c] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    if (parts[1]!.length === 4 || format === "YMD") { y = a; m = b; d = c; }
    else if (format === "MDY") { m = a; d = b; y = c; }
    else { d = a; m = b; y = c; }
  } else return null;
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  if (Number.isNaN(dt.getTime()) || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 1990 || y > 2100) return null;
  return dt;
}

/** "£1,234.50", "(12.00)", "-12", "12.00 CR", "1.234,50" → signed minor units, or null. */
export function parseAmount(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  let s = raw.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/\s*DR$/i.test(s)) { negative = true; s = s.replace(/\s*DR$/i, ""); }
  s = s.replace(/\s*CR$/i, "");
  s = s.replace(/[£$€\s]|GBP|EUR|USD/gi, "");
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith("+")) s = s.slice(1);
  // European format 1.234,56
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const minor = Math.round(Number(s) * 100);
  return negative ? -minor : minor;
}

export interface ParsedRow {
  line: number;
  occurredAt: Date | null;
  description: string;
  counterparty: string | null;
  amountMinor: number | null; // signed: negative = money out
  error?: string;
  hash?: string;
}

export function applyMapping(rows: string[][], m: Mapping): ParsedRow[] {
  const seen = new Map<string, number>();
  return rows.map((r, i) => {
    const line = i + 2; // +1 for header, +1 for 1-based
    const occurredAt = parseDate(r[m.date] ?? "", m.dateFormat);
    const description = (r[m.description] ?? "").replace(/\s+/g, " ").slice(0, 300);
    const counterparty = m.counterparty !== undefined ? (r[m.counterparty] ?? "").slice(0, 200) || null : null;
    let amountMinor: number | null;
    if (m.amount !== undefined) {
      const a = parseAmount(r[m.amount]);
      amountMinor = a === null ? null : m.invertAmount ? -a : a;
    } else {
      const out = parseAmount(r[m.moneyOut ?? -1]);
      const inn = parseAmount(r[m.moneyIn ?? -1]);
      amountMinor = out ? -Math.abs(out) : inn ? Math.abs(inn) : out === 0 || inn === 0 ? 0 : null;
    }
    const row: ParsedRow = { line, occurredAt, description, counterparty, amountMinor };
    if (!occurredAt) row.error = `Unreadable date "${(r[m.date] ?? "").slice(0, 30)}"`;
    else if (amountMinor === null) row.error = "Unreadable amount";
    else if (amountMinor === 0) row.error = "Zero amount";
    else if (!description) row.error = "Missing description";
    else {
      // Identical rows on the same day (two coffees) are legitimate, so the
      // fingerprint includes how many times this exact row appeared before.
      const base = `${occurredAt.toISOString().slice(0, 10)}|${amountMinor}|${description.toLowerCase()}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      row.hash = createHash("sha256").update(`${base}|${n}`).digest("hex").slice(0, 40);
    }
    return row;
  });
}

/** Prevents spreadsheet formula injection when exporting text cells. */
export function csvCell(v: string | number | null | undefined) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
