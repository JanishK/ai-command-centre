import { useState, type FormEvent } from "react";
import type { Business } from "@/lib/types";
import { Button, ErrorText, Field, Input, Select, Textarea } from "@/components/ui";

export type BusinessInput = Partial<Omit<Business, "id" | "role" | "isDemo" | "createdAt" | "updatedAt" | "_count" | "logoUrl">>;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COLORS = ["#6366f1", "#0ea5e9", "#059669", "#d97706", "#dc2626", "#db2777", "#7c3aed", "#475569"];

export function BusinessForm({ initial, onSubmit, submitting, error, submitLabel, readOnly }: {
  initial?: Partial<Business>; onSubmit: (v: BusinessInput) => void; submitting?: boolean; error?: unknown; submitLabel: string; readOnly?: boolean;
}) {
  const [v, setV] = useState<BusinessInput>({
    name: initial?.name ?? "", legalName: initial?.legalName ?? "", registrationNumber: initial?.registrationNumber ?? "", vatNumber: initial?.vatNumber ?? "",
    industry: initial?.industry ?? "", country: initial?.country ?? "GB", currency: initial?.currency ?? "GBP", brandColor: initial?.brandColor ?? "#6366f1",
    contactEmail: initial?.contactEmail ?? "", contactPhone: initial?.contactPhone ?? "", website: initial?.website ?? "", addressLine1: initial?.addressLine1 ?? "",
    addressLine2: initial?.addressLine2 ?? "", city: initial?.city ?? "", postcode: initial?.postcode ?? "", financialYearStartMonth: initial?.financialYearStartMonth ?? 4,
    notes: initial?.notes ?? "", aiAccessEnabled: initial?.aiAccessEnabled ?? true,
  });
  const set = (k: keyof BusinessInput) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit(v); };

  return (
    <form onSubmit={submit} className="space-y-6">
      <fieldset disabled={readOnly} className="space-y-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" className="sm:col-span-2"><Input required maxLength={120} value={v.name ?? ""} onChange={set("name")} /></Field>
          <Field label="Legal name" hint="As registered, if different"><Input value={v.legalName ?? ""} onChange={set("legalName")} /></Field>
          <Field label="Industry"><Input value={v.industry ?? ""} onChange={set("industry")} placeholder="e.g. Hospitality" /></Field>
          <Field label="Company number" hint="Companies House registration"><Input value={v.registrationNumber ?? ""} onChange={set("registrationNumber")} /></Field>
          <Field label="VAT number"><Input value={v.vatNumber ?? ""} onChange={set("vatNumber")} placeholder="GB123456789" /></Field>
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact email"><Input type="email" value={v.contactEmail ?? ""} onChange={set("contactEmail")} /></Field>
          <Field label="Phone"><Input type="tel" value={v.contactPhone ?? ""} onChange={set("contactPhone")} /></Field>
          <Field label="Website" className="sm:col-span-2"><Input type="url" placeholder="https://" value={v.website ?? ""} onChange={set("website")} /></Field>
          <Field label="Address line 1"><Input value={v.addressLine1 ?? ""} onChange={set("addressLine1")} /></Field>
          <Field label="Address line 2"><Input value={v.addressLine2 ?? ""} onChange={set("addressLine2")} /></Field>
          <Field label="Town / city"><Input value={v.city ?? ""} onChange={set("city")} /></Field>
          <Field label="Postcode"><Input value={v.postcode ?? ""} onChange={set("postcode")} /></Field>
        </section>
        <section className="grid gap-4 sm:grid-cols-3">
          <Field label="Currency"><Select value={v.currency} onChange={set("currency")}>{["GBP", "EUR", "USD"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Country"><Select value={v.country} onChange={set("country")}>{[["GB", "United Kingdom"], ["IE", "Ireland"], ["US", "United States"]].map(([c, n]) => <option key={c} value={c}>{n}</option>)}</Select></Field>
          <Field label="Financial year starts"><Select value={v.financialYearStartMonth} onChange={(e) => setV({ ...v, financialYearStartMonth: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Field>
        </section>
        <Field label="Colour" hint="Used to tell businesses apart across the app">
          <div className="flex flex-wrap gap-2">
            {COLORS.map((c) => (
              <button type="button" key={c} onClick={() => setV({ ...v, brandColor: c })} aria-label={`Colour ${c}`} aria-pressed={v.brandColor === c}
                className="size-7 rounded-full ring-offset-2 ring-offset-surface transition aria-pressed:ring-2 aria-pressed:ring-text" style={{ background: c }} />
            ))}
          </div>
        </Field>
        <Field label="Notes"><Textarea value={v.notes ?? ""} onChange={set("notes")} maxLength={5000} /></Field>
        <label className="flex items-start gap-3 rounded-lg border border-border p-3">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={!!v.aiAccessEnabled} onChange={(e) => setV({ ...v, aiAccessEnabled: e.target.checked })} />
          <span>
            <span className="block text-[13px] font-medium">Allow Claude to use this business's data</span>
            <span className="block text-xs text-muted">When off, this business is left out of briefings and AI answers entirely.</span>
          </span>
        </label>
      </fieldset>
      <ErrorText error={error} />
      {!readOnly && <div className="flex justify-end"><Button type="submit" loading={submitting}>{submitLabel}</Button></div>}
    </form>
  );
}
