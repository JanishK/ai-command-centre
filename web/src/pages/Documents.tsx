import { useRef, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, Bot, CalendarPlus, CheckSquare, Download, ExternalLink, File, FileImage, FileSpreadsheet, FileText, RotateCcw, Search, Sparkles, Trash2, Upload, X,
} from "lucide-react";
import { ApiError, del, get, patch, post } from "@/lib/api";
import { date, relative } from "@/lib/format";
import type { Business, DocAnalysis, DocumentItem, DocumentKind } from "@/lib/types";
import { Alert, Badge, BusinessDot, Button, Card, CardHeader, DemoBadge, EmptyState, ErrorText, Field, Input, Modal, PageHeader, Select, Skeleton, Textarea, cn } from "@/components/ui";

const KINDS: DocumentKind[] = ["INVOICE", "RECEIPT", "CONTRACT", "AGREEMENT", "REPORT", "POLICY", "CORRESPONDENCE", "OTHER"];
const kindLabel = (k: string) => k[0] + k.slice(1).toLowerCase();
const size = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const iconFor = (mime: string) => (mime.startsWith("image/") ? FileImage : mime.includes("sheet") || mime === "text/csv" ? FileSpreadsheet : mime === "application/pdf" || mime.startsWith("text/") ? FileText : File);
const MAX = 10 * 1024 * 1024;

async function uploadFile(businessId: string, file: File, kind: DocumentKind) {
  const qs = new URLSearchParams({ fileName: file.name, kind });
  const res = await fetch(`/api/businesses/${businessId}/documents?${qs}`, {
    method: "POST", credentials: "same-origin", body: file,
    headers: { "Content-Type": "application/octet-stream", "X-Requested-With": "command-centre" },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? `Upload failed (${res.status})`, data?.error?.code);
  return data as { document: DocumentItem; duplicateOf: { id: string; title: string } | null };
}

export function DocumentsPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState({ businessId: "all", kind: "", q: "", trash: false });
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const qs = new URLSearchParams();
  if (filter.businessId !== "all") qs.set("businessId", filter.businessId);
  if (filter.kind) qs.set("kind", filter.kind);
  if (filter.q) qs.set("q", filter.q);
  if (filter.trash) qs.set("trash", "1");
  const docs = useQuery({ queryKey: ["documents", qs.toString()], queryFn: () => get<{ documents: DocumentItem[] }>(`/documents?${qs}`) });
  const list = businesses.data?.businesses ?? [];
  const writable = list.filter((b) => b.role !== "VIEWER");

  return (
    <>
      <PageHeader title="Documents" description="Contracts, invoices, receipts and reports, stored privately and encrypted. Only members of the business can open them." actions={
        writable.length > 0 && <Button icon={Upload} onClick={() => setUploading(true)}>Upload</Button>
      } />
      <Card className="mb-4 p-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <form onSubmit={(e) => { e.preventDefault(); setFilter({ ...filter, q: search.trim() }); }} className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles, file names, notes and text files" className="pl-9" aria-label="Search documents" />
          </form>
          <div className="grid grid-cols-2 gap-2 md:flex">
            <Select value={filter.businessId} onChange={(e) => setFilter({ ...filter, businessId: e.target.value })} className="md:w-48" aria-label="Business">
              <option value="all">All businesses</option>
              {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
            <Select value={filter.kind} onChange={(e) => setFilter({ ...filter, kind: e.target.value })} className="md:w-40" aria-label="Type">
              <option value="">All types</option>
              {KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
            </Select>
          </div>
          <label className="flex items-center gap-2 px-1 text-sm"><input type="checkbox" checked={filter.trash} onChange={(e) => setFilter({ ...filter, trash: e.target.checked })} className="size-4 accent-[var(--accent)]" />Trash</label>
        </div>
      </Card>
      <ErrorText error={docs.error} />
      <Card>
        {docs.isLoading ? <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div> : docs.data?.documents.length ? (
          <ul className="divide-y divide-border">
            {docs.data.documents.map((d) => {
              const Icon = iconFor(d.mimeType);
              return (
                <li key={d.id}>
                  <button onClick={() => setOpenId(d.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted"><Icon className="size-[18px]" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{d.title}</p>
                      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                        <span className="flex items-center gap-1"><BusinessDot color={d.business.brandColor} />{d.business.name}</span>
                        <span>{size(d.sizeBytes)}</span><span>Added {relative(d.createdAt)}</span>
                        {d.aiSummarisedAt && <span className="flex items-center gap-0.5 text-accent"><Sparkles className="size-3" />Summarised</span>}
                      </p>
                    </div>
                    <Badge>{kindLabel(d.kind)}</Badge>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : filter.trash ? <EmptyState icon={Trash2} title="Trash is empty" /> : (
          <EmptyState icon={FileText} title={filter.q || filter.kind ? "No documents match" : "No documents yet"} action={writable.length > 0 && !filter.q && <Button size="sm" icon={Upload} onClick={() => setUploading(true)}>Upload a document</Button>}>
            {!list.length ? <>Add a business first. <Link to="/businesses?new=1" className="text-accent">Add a business</Link></> : "Upload PDFs, images, Word, Excel or text files up to 10 MB."}
          </EmptyState>
        )}
      </Card>
      {uploading && <UploadModal businesses={writable} defaultBusinessId={filter.businessId} onClose={() => setUploading(false)} onDone={(id) => { setUploading(false); qc.invalidateQueries({ queryKey: ["documents"] }); if (id) setOpenId(id); }} />}
      {openId && <DocumentModal id={openId} businesses={list} onClose={() => setOpenId(null)} />}
    </>
  );
}

function UploadModal({ businesses, defaultBusinessId, onClose, onDone }: { businesses: Business[]; defaultBusinessId: string; onClose: () => void; onDone: (id?: string) => void }) {
  const [businessId, setBusinessId] = useState(businesses.some((b) => b.id === defaultBusinessId) ? defaultBusinessId : businesses[0]?.id ?? "");
  const [kind, setKind] = useState<DocumentKind>("OTHER");
  const [files, setFiles] = useState<File[]>([]);
  const [results, setResults] = useState<{ name: string; ok: boolean; message?: string; id?: string }[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const run = useMutation({
    mutationFn: async () => {
      const out: typeof results = [];
      for (const f of files) {
        if (f.size > MAX) { out.push({ name: f.name, ok: false, message: "Larger than 10 MB" }); continue; }
        try {
          const r = await uploadFile(businessId, f, kind);
          out.push({ name: f.name, ok: true, id: r.document.id, message: r.duplicateOf ? `Same file as "${r.duplicateOf.title}"` : undefined });
        } catch (e) { out.push({ name: f.name, ok: false, message: e instanceof Error ? e.message : "Upload failed" }); }
      }
      setResults(out);
      return out;
    },
    onSuccess: (out) => { if (out.every((r) => r.ok && !r.message)) onDone(out.length === 1 ? out[0]!.id : undefined); },
  });
  const pick = (list: FileList | null) => { setResults([]); setFiles(Array.from(list ?? []).slice(0, 10)); };
  const done = results.length > 0;
  return (
    <Modal open onClose={() => (done ? onDone() : onClose())} title="Upload documents" footer={done ? <Button onClick={() => onDone()}>Done</Button> : (
      <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={Upload} disabled={!files.length} loading={run.isPending} onClick={() => run.mutate()}>Upload {files.length || ""}</Button></>
    )}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {businesses.length > 1 && <Field label="Business"><Select value={businessId} onChange={(e) => setBusinessId(e.target.value)}>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>}
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>{KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</Select></Field>
        </div>
        <button type="button" onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files); }}
          className={cn("flex w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-sm", drag ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2")}>
          <Upload className="size-5 text-muted" />
          <span className="font-medium">{files.length ? `${files.length} file${files.length === 1 ? "" : "s"} chosen` : "Choose files or drop them here"}</span>
          <span className="text-xs text-muted">PDF, PNG, JPEG, WebP, GIF, Word, Excel, PowerPoint, CSV or text. Up to 10 MB each.</span>
        </button>
        <input ref={input} type="file" multiple className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.docx,.xlsx,.pptx,.csv,.txt,.md" onChange={(e) => pick(e.target.files)} />
        {files.length > 0 && !done && <ul className="space-y-1 text-xs text-muted">{files.map((f) => <li key={f.name} className="flex justify-between gap-2"><span className="truncate">{f.name}</span><span>{size(f.size)}</span></li>)}</ul>}
        {done && <ul className="space-y-1 text-sm">{results.map((r) => <li key={r.name} className={cn("flex gap-2", r.ok ? "" : "text-danger")}>{r.ok ? <CheckSquare className="size-4 shrink-0 text-success" /> : <X className="size-4 shrink-0" />}<span className="min-w-0"><span className="block truncate">{r.name}</span>{r.message && <span className="block text-xs text-muted">{r.message}</span>}</span></li>)}</ul>}
        <p className="text-xs text-muted">Files are encrypted before they're stored and are never public. The type is checked from the file's content; web pages, scripts and macro files aren't accepted.</p>
      </div>
    </Modal>
  );
}

function DocumentModal({ id, businesses, onClose }: { id: string; businesses: Business[]; onClose: () => void }) {
  const qc = useQueryClient();
  const doc = useQuery({ queryKey: ["document", id], queryFn: () => get<{ document: DocumentItem & { aiSummary: DocAnalysis | null } }>(`/documents/${id}`) });
  const d = doc.data?.document;
  const role = businesses.find((b) => b.id === d?.businessId)?.role ?? "VIEWER";
  const [edit, setEdit] = useState<{ title: string; kind: DocumentKind; notes: string } | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const refresh = () => { qc.invalidateQueries({ queryKey: ["document", id] }); qc.invalidateQueries({ queryKey: ["documents"] }); };
  const save = useMutation({ mutationFn: () => patch(`/documents/${id}`, edit), onSuccess: () => { setEdit(null); refresh(); } });
  const analyse = useMutation({ mutationFn: () => post(`/documents/${id}/analyse`), onSuccess: refresh });
  const trash = useMutation({ mutationFn: () => del(`/documents/${id}`), onSuccess: () => { refresh(); onClose(); } });
  const restore = useMutation({ mutationFn: () => post(`/documents/${id}/restore`), onSuccess: refresh });
  const purge = useMutation({ mutationFn: () => del(`/documents/${id}/permanent`), onSuccess: () => { refresh(); onClose(); } });
  const addTask = useMutation({ mutationFn: (title: string) => post(`/businesses/${d!.businessId}/tasks`, { title: title.slice(0, 200) }), onSuccess: (_r, t) => { setAdded(new Set(added).add(`t:${t}`)); qc.invalidateQueries({ queryKey: ["tasks"] }); } });
  const addEvent = useMutation({
    mutationFn: (k: { date: string; label: string }) => { const end = new Date(`${k.date}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 1); return post(`/businesses/${d!.businessId}/calendar/events`, { title: `${k.label} (${d!.title})`.slice(0, 300), startsAt: `${k.date}T00:00:00.000Z`, endsAt: end.toISOString(), allDay: true, isImportant: true }); },
    onSuccess: (_r, k) => { setAdded(new Set(added).add(`d:${k.date}${k.label}`)); qc.invalidateQueries({ queryKey: ["calendar"] }); },
  });
  const a = d?.aiSummary ?? null;
  const canRead = d && (d.mimeType === "application/pdf" || d.mimeType.startsWith("image/") || d.mimeType.startsWith("text/"));
  const inline = d && (d.mimeType === "application/pdf" || d.mimeType.startsWith("image/"));

  return (
    <Modal open onClose={onClose} size="lg" title={d?.title ?? "Document"} footer={d && (
      <>
        {role !== "VIEWER" && (d.deletedAt
          ? <><Button variant="secondary" icon={RotateCcw} loading={restore.isPending} onClick={() => restore.mutate()}>Restore</Button>{(role === "ADMIN" || role === "OWNER") && <Button variant="danger" icon={Trash2} loading={purge.isPending} onClick={() => purge.mutate()}>Delete permanently</Button>}</>
          : <Button variant="ghost" icon={Trash2} className="mr-auto text-danger" loading={trash.isPending} onClick={() => trash.mutate()}>Move to trash</Button>)}
        {!d.deletedAt && <>
          {inline && <a href={`/api/documents/${d.id}/download?inline=1`} target="_blank" rel="noopener noreferrer"><Button variant="secondary" icon={ExternalLink}>Open</Button></a>}
          <a href={`/api/documents/${d.id}/download`}><Button icon={Download}>Download</Button></a>
        </>}
      </>
    )}>
      {doc.isLoading || !d ? <Skeleton className="h-40" /> : (
        <div className="space-y-4">
          {d.business.isDemo && <DemoBadge />}
          {d.deletedAt && <Alert tone="warning">In the trash since {date(d.deletedAt, { day: "numeric", month: "short", year: "numeric" })}. Restore it to download.</Alert>}
          {edit ? (
            <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                <Field label="Title"><Input required maxLength={200} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
                <Field label="Type"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as DocumentKind })}>{KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</Select></Field>
              </div>
              <Field label="Notes"><Textarea rows={2} maxLength={2000} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
              <div className="flex gap-2"><Button type="submit" size="sm" loading={save.isPending}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></div>
              <ErrorText error={save.error} />
            </form>
          ) : (
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2 text-sm">
              <div><p className="text-xs text-muted">Business</p><p className="flex items-center gap-1.5"><BusinessDot color={d.business.brandColor} />{d.business.name}</p></div>
              <div><p className="text-xs text-muted">Type</p><p>{kindLabel(d.kind)}</p></div>
              <div><p className="text-xs text-muted">File</p><p className="max-w-[220px] truncate">{d.originalName} · {size(d.sizeBytes)}</p></div>
              <div><p className="text-xs text-muted">Added</p><p>{date(d.createdAt, { day: "numeric", month: "short", year: "numeric" })}</p></div>
              {role !== "VIEWER" && !d.deletedAt && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEdit({ title: d.title, kind: d.kind, notes: d.notes ?? "" })}>Edit details</Button>}
              {d.notes && <p className="w-full whitespace-pre-wrap text-muted">{d.notes}</p>}
            </div>
          )}

          <Card className="shadow-none">
            <CardHeader icon={Bot} title="Claude's summary" description={a ? `Summarised ${relative(d.aiSummarisedAt!)}. Check important details against the document.` : "Key dates, amounts, parties and anything that needs action."} action={
              role !== "VIEWER" && !d.deletedAt && canRead && <Button size="sm" variant={a ? "ghost" : "secondary"} icon={Sparkles} loading={analyse.isPending} onClick={() => analyse.mutate()}>{a ? "Redo" : "Summarise"}</Button>
            } />
            <div className="space-y-3 px-5 pb-5 text-sm">
              <ErrorText error={analyse.error} />
              {!canRead && <p className="text-muted">Claude can read PDFs, images and text files. Save Word or Excel files as PDF to summarise them.</p>}
              {a && (
                <>
                  {a.injectionAttempt && <Alert tone="danger" icon={AlertTriangle} title="This document contains instructions aimed at an AI">Claude ignored them. Treat the document with suspicion.</Alert>}
                  <p>{a.summary}</p>
                  {a.parties.length > 0 && <p className="text-xs text-muted">Parties: {a.parties.join(", ")}</p>}
                  {a.amounts.length > 0 && (
                    <div><p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Amounts</p>
                      <ul className="space-y-0.5">{a.amounts.map((m, i) => <li key={i} className="flex justify-between gap-2"><span>{m.label}</span><span className="tabular">{m.currency} {m.amount}</span></li>)}</ul>
                    </div>
                  )}
                  {a.keyDates.length > 0 && (
                    <div><p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Key dates</p>
                      <ul className="space-y-1">{a.keyDates.map((k, i) => {
                        const valid = /^\d{4}-\d{2}-\d{2}$/.test(k.date);
                        return (
                          <li key={i} className="flex items-center gap-2">
                            <span className="w-28 shrink-0 tabular">{valid ? date(`${k.date}T12:00:00Z`, { day: "numeric", month: "short", year: "numeric" }) : k.date}</span>
                            <span className="min-w-0 flex-1">{k.label}</span>
                            {valid && role !== "VIEWER" && (added.has(`d:${k.date}${k.label}`) ? <Badge tone="success">Added</Badge> : <Button size="sm" variant="ghost" icon={CalendarPlus} aria-label="Add to calendar" loading={addEvent.isPending && addEvent.variables === k} onClick={() => addEvent.mutate(k)} />)}
                          </li>
                        );
                      })}</ul>
                    </div>
                  )}
                  {a.actionItems.length > 0 && (
                    <div><p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">To do</p>
                      <ul className="space-y-1">{a.actionItems.map((t, i) => (
                        <li key={i} className="flex items-center gap-2"><span className="min-w-0 flex-1">{t}</span>
                          {role !== "VIEWER" && (added.has(`t:${t}`) ? <Badge tone="success">Task added</Badge> : <Button size="sm" variant="ghost" icon={CheckSquare} aria-label="Add as task" loading={addTask.isPending && addTask.variables === t} onClick={() => addTask.mutate(t)} />)}
                        </li>
                      ))}</ul>
                    </div>
                  )}
                  {a.risks.length > 0 && <Alert tone="warning" title="Worth a second look"><ul className="list-disc pl-4">{a.risks.map((r, i) => <li key={i}>{r}</li>)}</ul><p className="mt-1 text-xs">Not legal advice. Check with a professional before relying on this.</p></Alert>}
                </>
              )}
              <ErrorText error={addTask.error ?? addEvent.error} />
            </div>
          </Card>
          <ErrorText error={trash.error ?? restore.error ?? purge.error} />
        </div>
      )}
    </Modal>
  );
}
