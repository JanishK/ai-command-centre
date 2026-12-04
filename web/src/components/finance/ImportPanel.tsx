import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileUp, History, Undo2, Upload } from "lucide-react";
import { del, get, post } from "@/lib/api";
import { date, dateTime, money } from "@/lib/format";
import type { Business, Category, ImportBatch, ImportMapping, ImportPreview } from "@/lib/types";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorText, Field, Modal, Select, Skeleton, cn } from "@/components/ui";

const MAX_BYTES = 2_000_000;

export function ImportPanel({ businesses }: { businesses: Business[] }) {
  const qc = useQueryClient();
  const writable = businesses.filter((b) => b.role !== "VIEWER");
  const [businessId, setBusinessId] = useState(writable[0]?.id ?? "");
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [fileError, setFileError] = useState("");
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [done, setDone] = useState<{ imported: number; duplicates: number; errors: number; flagged: number } | null>(null);
  const [undo, setUndo] = useState<ImportBatch | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const biz = writable.find((b) => b.id === businessId);

  const categories = useQuery({ queryKey: ["categories", businessId], queryFn: () => get<{ categories: Category[] }>(`/businesses/${businessId}/categories`), enabled: !!businessId });
  const history = useQuery({ queryKey: ["imports", businessId], queryFn: () => get<{ imports: ImportBatch[] }>(`/businesses/${businessId}/imports`), enabled: !!businessId });

  const preview = useMutation({
    mutationFn: ({ f, m }: { f: { name: string; csv: string }; m: ImportMapping | null }) => post<ImportPreview>(`/businesses/${businessId}/imports/preview`, { fileName: f.name, csv: f.csv, ...(m ? { mapping: m } : {}) }),
    onSuccess: (p) => { if (!mapping) setMapping(p.mapping); },
  });
  // Re-check the preview whenever the mapping changes.
  useEffect(() => { if (file && mapping) preview.mutate({ f: file, m: mapping }); }, [JSON.stringify(mapping)]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useMutation({
    mutationFn: () => post<{ batch: ImportBatch; errors: number; flagged: number }>(`/businesses/${businessId}/imports`, { fileName: file!.name, csv: file!.csv, mapping, categoryId: categoryId || null }),
    onSuccess: (r) => {
      setDone({ imported: r.batch.importedCount, duplicates: r.batch.duplicateCount, errors: r.errors, flagged: r.flagged });
      reset(false);
      ["transactions", "finance-report", "imports", "overview", "categories"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
  });
  const undoMut = useMutation({
    mutationFn: (b: ImportBatch) => del<{ deleted: number }>(`/businesses/${businessId}/imports/${b.id}`),
    onSuccess: () => { setUndo(null); ["transactions", "finance-report", "imports", "overview"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); },
  });

  function reset(clearDone = true, clearInput = true) {
    setFile(null); setMapping(null); preview.reset(); setFileError(""); if (clearDone) setDone(null);
    if (clearInput && inputRef.current) inputRef.current.value = "";
  }

  async function pick(f: File | undefined) {
    reset(true, false);
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name)) return setFileError("Choose a .csv file exported from your bank.");
    if (f.size > MAX_BYTES) return setFileError("That file is larger than 2 MB. Export a shorter date range.");
    const csv = await f.text();
    const picked = { name: f.name, csv };
    setFile(picked);
    preview.mutate({ f: picked, m: null });
  }

  if (!writable.length) return <Card><EmptyState icon={Upload} title="No business you can import into">You need member access or higher to import statements.</EmptyState></Card>;

  const p = preview.data;
  const cols = p?.header ?? [];
  const split = mapping ? mapping.amount === undefined : false;
  const set = (patch: Partial<ImportMapping>) => setMapping((m) => ({ ...(m ?? { dateFormat: "DMY", invertAmount: false }), ...patch }));
  const colSelect = (label: string, key: keyof ImportMapping, optional = false) => (
    <Field label={label}>
      <Select value={mapping?.[key] === undefined ? "" : String(mapping[key])} onChange={(e) => set({ [key]: e.target.value === "" ? undefined : Number(e.target.value) })} aria-label={label}>
        <option value="">{optional ? "Not in this file" : "Choose a column…"}</option>
        {cols.map((c, i) => <option key={i} value={i}>{c || `Column ${i + 1}`}</option>)}
      </Select>
    </Field>
  );

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
      <Card>
        <CardHeader icon={FileUp} title="Import a bank statement" description="Upload the CSV export from your bank's website. You'll see exactly what will be added before anything is saved. Nothing here connects to your bank." />
        <div className="space-y-4 px-5 pb-5">
          {done && (
            <Alert tone="success" icon={CheckCircle2} title={`Imported ${done.imported} transaction${done.imported === 1 ? "" : "s"}`}>
              {done.duplicates > 0 && `${done.duplicates} already imported earlier and skipped. `}
              {done.errors > 0 && `${done.errors} row${done.errors === 1 ? "" : "s"} couldn't be read and ${done.errors === 1 ? "was" : "were"} skipped. `}
              {done.flagged > 0 && `${done.flagged} unusual payment${done.flagged === 1 ? " was" : "s were"} flagged for review.`}
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
            <Field label="Business">
              <Select value={businessId} onChange={(e) => { setBusinessId(e.target.value); reset(); setCategoryId(""); }}>
                {writable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Statement file (.csv, up to 2 MB)" error={fileError}>
              <input ref={inputRef} type="file" accept=".csv,text/csv,.txt" onChange={(e) => pick(e.target.files?.[0])}
                className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:text-sm file:font-medium file:text-text hover:file:bg-border" />
            </Field>
          </div>
          {biz?.isDemo && <Alert tone="warning">This is a demo business. Imported rows are real records in it, but they'll be removed if you clear demo data.</Alert>}
          <ErrorText error={preview.error ?? commit.error} />

          {file && preview.isPending && !p && <Skeleton className="h-40" />}
          {file && p && mapping && (
            <>
              <div>
                <h3 className="mb-2 text-sm font-semibold">Match the columns</h3>
                <p className="mb-3 text-xs text-muted">We guessed from the header row. Check the preview below and change anything that looks wrong.</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {colSelect("Date", "date")}
                  {colSelect("Description", "description")}
                  {colSelect("Payee (optional)", "counterparty", true)}
                  <Field label="Amounts are in">
                    <Select value={split ? "split" : "single"} onChange={(e) => e.target.value === "split" ? set({ amount: undefined, moneyOut: mapping.moneyOut ?? 0, moneyIn: mapping.moneyIn }) : set({ amount: mapping.moneyOut ?? 0, moneyOut: undefined, moneyIn: undefined })}>
                      <option value="single">One column (money out is negative)</option>
                      <option value="split">Separate money in / money out columns</option>
                    </Select>
                  </Field>
                  {split ? <>{colSelect("Money out", "moneyOut", true)}{colSelect("Money in", "moneyIn", true)}</> : colSelect("Amount", "amount")}
                  <Field label="Date format">
                    <Select value={mapping.dateFormat} onChange={(e) => set({ dateFormat: e.target.value as ImportMapping["dateFormat"] })}>
                      <option value="DMY">Day/Month/Year (UK)</option><option value="MDY">Month/Day/Year (US)</option><option value="YMD">Year-Month-Day</option>
                    </Select>
                  </Field>
                  {!split && (
                    <label className="flex items-center gap-2 self-end pb-2 text-sm">
                      <input type="checkbox" checked={mapping.invertAmount} onChange={(e) => set({ invertAmount: e.target.checked })} className="size-4 accent-[var(--accent)]" />
                      Money out is shown as positive numbers
                    </label>
                  )}
                </div>
              </div>

              {p.needsMapping ? <Alert tone="warning">Choose the date, description and amount columns to see a preview.</Alert> : (
                <>
                  <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <Summary label="New transactions" value={String(p.stats.newRows)} strong />
                    <Summary label="Already imported" value={String(p.stats.duplicates)} />
                    <Summary label="Unreadable rows" value={String(p.stats.errors)} tone={p.stats.errors ? "warning" : undefined} />
                    <Summary label="In / out" value={`${money(p.stats.moneyIn, biz?.currency)} / ${money(p.stats.moneyOut, biz?.currency)}`} />
                  </div>
                  {p.errors.length > 0 && (
                    <details className="rounded-lg border border-border px-3 py-2 text-xs">
                      <summary className="cursor-pointer font-medium">Rows that will be skipped ({p.stats.errors})</summary>
                      <ul className="mt-2 space-y-0.5 text-muted">{p.errors.map((e) => <li key={e.line}>Line {e.line}: {e.error}</li>)}</ul>
                    </details>
                  )}
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full min-w-[520px] text-sm">
                      <thead className="bg-surface-2 text-left text-xs text-muted"><tr><th className="px-3 py-2">Line</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Description</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2" /></tr></thead>
                      <tbody className="divide-y divide-border">
                        {p.preview.slice(0, 12).map((r) => (
                          <tr key={r.line} className={cn((r.error || r.duplicate) && "text-muted")}>
                            <td className="px-3 py-1.5 tabular text-xs">{r.line}</td>
                            <td className="px-3 py-1.5 whitespace-nowrap">{r.occurredAt ? date(r.occurredAt, { day: "numeric", month: "short", year: "numeric" }) : "?"}</td>
                            <td className="max-w-[260px] truncate px-3 py-1.5">{r.description || "—"}</td>
                            <td className={cn("px-3 py-1.5 text-right tabular whitespace-nowrap", r.amountMinor && r.amountMinor > 0 && !r.error && "text-success")}>{r.amountMinor === null ? "?" : money(r.amountMinor, biz?.currency)}</td>
                            <td className="px-3 py-1.5 text-right">{r.error ? <Badge tone="warning">{r.error}</Badge> : r.duplicate ? <Badge>Already imported</Badge> : null}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {p.stats.rows > 12 && <p className="border-t border-border px-3 py-2 text-xs text-muted">Showing the first 12 of {p.stats.rows} rows.</p>}
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <Field label="Category for money out (optional)" className="sm:w-72">
                      <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                        <option value="">Leave uncategorised</option>
                        {categories.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </Select>
                    </Field>
                    <div className="flex gap-2 sm:ml-auto">
                      <Button variant="secondary" onClick={() => reset()}>Cancel</Button>
                      <Button icon={Upload} loading={commit.isPending} disabled={!p.stats.newRows || preview.isPending} onClick={() => commit.mutate()}>
                        Import {p.stats.newRows} transaction{p.stats.newRows === 1 ? "" : "s"}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader icon={History} title="Past imports" description={biz?.name} />
        <div className="px-3 pb-3">
          {history.isLoading ? <Skeleton className="h-24" /> : history.data?.imports.length ? (
            <ul className="divide-y divide-border">
              {history.data.imports.map((b) => (
                <li key={b.id} className="flex items-start gap-2 px-2 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate font-medium", b.undoneAt && "text-muted line-through")}>{b.fileName}</p>
                    <p className="text-xs text-muted">{dateTime(b.createdAt)} · {b.importedCount} added{b.duplicateCount ? `, ${b.duplicateCount} skipped` : ""}</p>
                  </div>
                  {b.undoneAt ? <Badge>Undone</Badge> : biz && ["ADMIN", "OWNER"].includes(biz.role) && b.importedCount > 0 && (
                    <Button size="sm" variant="ghost" icon={Undo2} onClick={() => setUndo(b)}>Undo</Button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="px-2 py-4 text-sm text-muted">No imports yet for this business.</p>}
        </div>
      </Card>

      <Modal open={!!undo} onClose={() => setUndo(null)} title="Undo this import?" footer={
        <><Button variant="secondary" onClick={() => setUndo(null)}>Keep it</Button><Button variant="danger" loading={undoMut.isPending} onClick={() => undo && undoMut.mutate(undo)}>Delete {undo?.importedCount} transactions</Button></>
      }>
        <p className="text-sm">This deletes the {undo?.importedCount} transactions added from <strong>{undo?.fileName}</strong>, including any categories or notes you've added to them since. Other transactions aren't touched.</p>
        <ErrorText error={undoMut.error} />
      </Modal>
    </div>
  );
}

function Summary({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "warning" }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("tabular", strong && "text-base font-semibold", tone === "warning" && "text-warning")}>{value}</p>
    </div>
  );
}
