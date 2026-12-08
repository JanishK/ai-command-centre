import { Link, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ChevronRight, Plus, ShoppingBag } from "lucide-react";
import { get, post } from "@/lib/api";
import type { Business } from "@/lib/types";
import { Badge, BusinessAvatar, Button, Card, DemoBadge, EmptyState, ErrorText, Modal, PageHeader, Skeleton } from "@/components/ui";
import { BusinessForm, type BusinessInput } from "@/components/BusinessForm";

export function BusinessesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const open = params.get("new") === "1";
  const q = useQuery({ queryKey: ["businesses"], queryFn: () => get<{ businesses: Business[] }>("/businesses") });
  const create = useMutation({
    mutationFn: (v: BusinessInput) => post<{ business: Business }>("/businesses", v),
    onSuccess: ({ business }) => {
      qc.invalidateQueries();
      navigate(`/businesses/${business.id}`);
    },
  });

  // A dropship store: a business set up for online retail, with the researched picks loaded.
  const startStore = useMutation({
    mutationFn: async () => {
      const { business } = await post<{ business: Business }>("/businesses", { name: "Dropship Store", industry: "E-commerce (dropshipping)", brandColor: "#e11d48" });
      await post(`/businesses/${business.id}/store/load-picks`);
      return business;
    },
    onSuccess: (business) => {
      qc.invalidateQueries();
      navigate(`/businesses/${business.id}#store`);
    },
  });

  return (
    <>
      <PageHeader title="Businesses" description="Each business is a separate, isolated workspace."
        actions={<>
          <Button variant="secondary" icon={ShoppingBag} loading={startStore.isPending} onClick={() => startStore.mutate()}>Start a dropship store</Button>
          <Button icon={Plus} onClick={() => setParams({ new: "1" })}>New business</Button>
        </>} />
      <ErrorText error={q.error ?? startStore.error} />
      {q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 rounded-xl" />)}</div>
      ) : q.data?.businesses.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.businesses.map((b) => (
            <Link key={b.id} to={`/businesses/${b.id}`} className="group">
              <Card className="h-full p-5 transition hover:-translate-y-0.5 hover:shadow-md animate-in">
                <div className="flex items-start gap-3">
                  <BusinessAvatar name={b.name} color={b.brandColor} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{b.name}</p>
                    <p className="truncate text-[13px] text-muted">{[b.industry, b.city].filter(Boolean).join(" · ") || "No details yet"}</p>
                  </div>
                  <ChevronRight className="size-4 text-muted transition group-hover:translate-x-0.5" />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-1.5">
                  <Badge>{b.role.toLowerCase()}</Badge>
                  {b.isDemo && <DemoBadge />}
                  {!b.aiAccessEnabled && <Badge>AI off</Badge>}
                  <span className="ml-auto text-xs text-muted">{b._count?.tasks ?? 0} open task{b._count?.tasks === 1 ? "" : "s"}</span>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card><EmptyState icon={Building2} title="No businesses yet" action={<Button icon={Plus} onClick={() => setParams({ new: "1" })}>Add your first business</Button>}>Add a business to start organising its finances, tasks, documents and communications.</EmptyState></Card>
      )}
      <Modal open={open} onClose={() => { setParams({}); create.reset(); }} title="New business" size="lg">
        <BusinessForm submitLabel="Create business" onSubmit={(v) => create.mutate(v)} submitting={create.isPending} error={create.error} />
      </Modal>
    </>
  );
}
