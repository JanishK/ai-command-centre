import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Info, Pencil, Plus, ShoppingBag, Sparkles, Trash2 } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { money } from "@/lib/format";
import type { Role } from "@/lib/types";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorText, Field, Input, Modal, Select, Skeleton, Stat, Textarea } from "@/components/ui";

type Status = "IDEA" | "TESTING" | "LIVE" | "DROPPED";
export interface StoreProduct {
  id: string; title: string; category: string | null; description: string | null; supplier: string | null; supplierRef: string | null;
  supplierUrl: string | null; shipsFrom: string; costMinor: number; shippingMinor: number; priceMinor: number; compareAtMinor: number | null;
  evidence: string | null; status: Status; feeMinor: number; vatMinor: number; profitMinor: number; marginPercent: number;
}
interface StoreState { products: StoreProduct[]; summary: { count: number; live: number; averageProfitMinor: number; averageMarginPercent: number } }

const STATUS: Record<Status, { label: string; tone: "neutral" | "warning" | "success" | "danger" }> = {
  IDEA: { label: "Idea", tone: "neutral" }, TESTING: { label: "Testing", tone: "warning" }, LIVE: { label: "Live", tone: "success" }, DROPPED: { label: "Dropped", tone: "danger" },
};
const RANK: Record<Role, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };
export const looksLikeStore = (industry: string | null) => !!industry && /shop|store|commerce|dropship|retail/i.test(industry);

export function StorePanel({ businessId, role, currency, industry }: { businessId: string; role: Role; currency: string; industry: string | null }) {
  const qc = useQueryClient();
  const key = ["store", businessId];
  const base = `/businesses/${businessId}/store`;
  const q = useQuery({ queryKey: key, queryFn: () => get<StoreState>(`${base}/products`) });
  const [editing, setEditing] = useState<StoreProduct | "new" | null>(null);
  const [removing, setRemoving] = useState<StoreProduct | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: key });
  const load = useMutation({ mutationFn: () => post<{ added: number }>(`${base}/load-picks`), onSuccess: done });
  const setStatus = useMutation({ mutationFn: (v: { id: string; status: Status }) => patch(`${base}/products/${v.id}`, { status: v.status }), onSuccess: done });
  const remove = useMutation({ mutationFn: (id: string) => del(`${base}/products/${id}`, {}), onSuccess: () => { setRemoving(null); done(); } });

  // "Start a dropship store" lands on #store; scroll there once the list has rendered.
  const loaded = !!q.data;
  useEffect(() => {
    if (loaded && window.location.hash === "#store") document.getElementById("store")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loaded]);

  const canEdit = RANK[role] >= RANK.ADMIN;
  const canExport = RANK[role] >= RANK.MEMBER;
  const m = (minor: number) => money(minor, currency);

  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.error || !q.data) return <ErrorText error={q.error} />;
  const { products, summary } = q.data;
  if (!products.length && !looksLikeStore(industry)) return null;

  return (
    <Card id="store">
      <CardHeader
        icon={ShoppingBag}
        title="Store products"
        description="Costs, prices and profit per sale before ads. Export to Shopify as drafts, then review and publish there."
        action={products.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {canExport && <a href={`/api${base}/shopify.csv`} download className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium shadow-card hover:bg-surface-2"><Download className="size-4" />Shopify CSV</a>}
            {canEdit && <Button size="sm" icon={Plus} onClick={() => setEditing("new")}>Add product</Button>}
          </div>
        )}
      />
      <div className="px-5 pb-5">
        {!products.length ? (
          <EmptyState icon={ShoppingBag} title="No products yet"
            action={canEdit && <div className="flex flex-wrap justify-center gap-2"><Button icon={Sparkles} loading={load.isPending} onClick={() => load.mutate()}>Load 10 December 2026 picks</Button><Button variant="secondary" icon={Plus} onClick={() => setEditing("new")}>Add product</Button></div>}>
            Start from ten researched trending products with supplier costs and UK prices, or add your own.
          </EmptyState>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Products" value={summary.count} />
              <Stat label="Live" value={summary.live} />
              <Stat label="Avg profit per sale" value={m(summary.averageProfitMinor)} sub="before ads" />
              <Stat label="Avg margin" value={`${summary.averageMarginPercent}%`} />
            </div>
            {products.some((p) => p.vatMinor > 0) && (
              <div className="mb-4"><Alert tone="warning" icon={Info} title="VAT is taken off products shipped from abroad">
                UK VAT is charged at the point of sale on goods of £135 or less sent from outside the UK, so you'd need to register for VAT. Products held in a UK warehouse avoid this while you're under the VAT threshold. Set "Ships from" to GB for those.
              </Alert></div>
            )}
            <div className="-mx-5 overflow-x-auto">
              <table className="w-full min-w-[760px] text-[13px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-border">
                    <th className="px-5 py-2 font-medium">Product</th>
                    <th className="px-2 py-2 text-right font-medium">Cost + post</th>
                    <th className="px-2 py-2 text-right font-medium">Price</th>
                    <th className="px-2 py-2 text-right font-medium">VAT + fees</th>
                    <th className="px-2 py-2 text-right font-medium">Profit</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-5 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id} className="border-b border-border/60 align-top last:border-0">
                      <td className="px-5 py-2.5">
                        <p className="font-medium">{p.title}</p>
                        <p className="text-xs text-muted">{[p.category, p.supplier, p.supplierRef].filter(Boolean).join(" · ")} · ships from {p.shipsFrom}</p>
                        {p.evidence && <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer text-accent">Why this product</summary><p className="mt-1 max-w-prose whitespace-pre-line">{p.evidence}</p></details>}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{m(p.costMinor + p.shippingMinor)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{m(p.priceMinor)}{p.compareAtMinor ? <span className="block text-xs text-muted line-through">{m(p.compareAtMinor)}</span> : null}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-muted">{m(p.vatMinor + p.feeMinor)}</td>
                      <td className={`px-2 py-2.5 text-right font-medium tabular-nums ${p.profitMinor > 0 ? "text-success" : "text-danger"}`}>{m(p.profitMinor)}<span className="block text-xs font-normal text-muted">{p.marginPercent}%</span></td>
                      <td className="px-2 py-2.5">
                        {canEdit ? (
                          <Select aria-label={`Status of ${p.title}`} className="h-8 w-28 text-[13px]" value={p.status} onChange={(e) => setStatus.mutate({ id: p.id, status: e.target.value as Status })}>
                            {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
                          </Select>
                        ) : <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        {canEdit && <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" aria-label={`Edit ${p.title}`} icon={Pencil} onClick={() => setEditing(p)} />
                          <Button size="sm" variant="ghost" aria-label={`Remove ${p.title}`} icon={Trash2} onClick={() => setRemoving(p)} />
                        </div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted">Profit = price − product − post − card fees (2% + 25p estimate) − VAT where it applies. Advertising comes out of this. Check every cost on the live supplier listing before you sell.</p>
          </>
        )}
        <ErrorText error={load.error ?? setStatus.error} />
      </div>
      {editing && <ProductModal businessId={businessId} currency={currency} product={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); done(); }} />}
      <Modal open={!!removing} onClose={() => { setRemoving(null); remove.reset(); }} title="Remove this product?"
        footer={<><Button variant="secondary" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>Remove</Button></>}>
        <p className="text-sm text-muted">{removing?.title} will be removed from this list. It doesn't change anything in Shopify. To keep its history, set its status to Dropped instead.</p>
        <ErrorText error={remove.error} />
      </Modal>
    </Card>
  );
}

const toPounds = (minor: number | null | undefined) => (minor == null ? "" : (minor / 100).toFixed(2));
const toMinor = (s: string) => Math.round(Number.parseFloat(s || "0") * 100);

function ProductModal({ businessId, currency, product, onClose, onSaved }: { businessId: string; currency: string; product: StoreProduct | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    title: product?.title ?? "", category: product?.category ?? "", supplier: product?.supplier ?? "", supplierRef: product?.supplierRef ?? "",
    supplierUrl: product?.supplierUrl ?? "", shipsFrom: product?.shipsFrom ?? "CN", cost: toPounds(product?.costMinor), shipping: toPounds(product?.shippingMinor ?? 0),
    price: toPounds(product?.priceMinor), compareAt: toPounds(product?.compareAtMinor), description: product?.description ?? "", evidence: product?.evidence ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: f.title, category: f.category, supplier: f.supplier, supplierRef: f.supplierRef, supplierUrl: f.supplierUrl, shipsFrom: f.shipsFrom,
        costMinor: toMinor(f.cost), shippingMinor: toMinor(f.shipping), priceMinor: toMinor(f.price), compareAtMinor: f.compareAt ? toMinor(f.compareAt) : null,
        description: f.description, evidence: f.evidence,
      };
      const base = `/businesses/${businessId}/store/products`;
      return product ? patch(`${base}/${product.id}`, body) : post(base, body);
    },
    onSuccess: onSaved,
  });
  const sym = currency === "GBP" ? "£" : currency;
  return (
    <Modal open onClose={onClose} size="lg" title={product ? "Edit product" : "Add product"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.title || !f.price} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" className="sm:col-span-2"><Input value={f.title} onChange={set("title")} maxLength={140} autoFocus /></Field>
        <Field label="Category"><Input value={f.category} onChange={set("category")} maxLength={80} /></Field>
        <Field label="Ships from" hint="GB if the supplier holds it in a UK warehouse">
          <Select value={f.shipsFrom} onChange={set("shipsFrom")}>
            <option value="CN">China (CN)</option><option value="GB">UK warehouse (GB)</option><option value="US">USA (US)</option><option value="DE">EU warehouse (DE)</option>
          </Select>
        </Field>
        <Field label="Supplier"><Input value={f.supplier} onChange={set("supplier")} placeholder="CJ Dropshipping" maxLength={80} /></Field>
        <Field label="Supplier SKU or search term"><Input value={f.supplierRef} onChange={set("supplierRef")} maxLength={200} /></Field>
        <Field label="Supplier link" className="sm:col-span-2"><Input value={f.supplierUrl} onChange={set("supplierUrl")} placeholder="https://" maxLength={500} /></Field>
        <Field label={`Product cost (${sym})`}><Input inputMode="decimal" value={f.cost} onChange={set("cost")} /></Field>
        <Field label={`Post to customer (${sym})`}><Input inputMode="decimal" value={f.shipping} onChange={set("shipping")} /></Field>
        <Field label={`Selling price inc. VAT (${sym})`}><Input inputMode="decimal" value={f.price} onChange={set("price")} /></Field>
        <Field label={`Was price (${sym})`} hint="Optional. Only show a price you really charged."><Input inputMode="decimal" value={f.compareAt} onChange={set("compareAt")} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea rows={3} value={f.description} onChange={set("description")} maxLength={2000} /></Field>
        <Field label="Why this product (evidence)" className="sm:col-span-2"><Textarea rows={3} value={f.evidence} onChange={set("evidence")} maxLength={2000} /></Field>
      </div>
      <div className="mt-3"><ErrorText error={save.error} /></div>
    </Modal>
  );
}
