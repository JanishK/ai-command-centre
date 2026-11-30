export function money(minor: number, currency: string | null = "GBP") {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: currency ?? "GBP", maximumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
}
export function moneyShort(minor: number, currency: string | null = "GBP") {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: currency ?? "GBP", notation: "compact", maximumFractionDigits: 1 }).format(minor / 100);
}
export function date(d: string | Date, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("en-GB", opts).format(new Date(d));
}
export function dateTime(d: string | Date) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(d));
}
export function relative(d: string | Date) {
  const diff = new Date(d).getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}
export const monthLabel = (ym: string) => new Intl.DateTimeFormat("en-GB", { month: "short" }).format(new Date(`${ym}-01T00:00:00Z`));
