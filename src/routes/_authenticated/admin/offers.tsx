import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, ImageOff, Pencil, Plus, Search, Trash2, Type } from "lucide-react";
import { toast } from "sonner";
import { deleteOffer, duplicateOffer, listOffers, setOfferActive } from "@/lib/offers.functions";
import { OFFER_REFETCH_MS, withImageLinks } from "@/lib/offer-images";
import { offerStatus, type OfferStatus, type OfferWithImage } from "@/lib/offers";
import { fmtDate } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { OfferFormDialog } from "@/components/offers/offer-form-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/admin/offers")({
  head: () => ({
    meta: [
      { title: "Offers — LBGS" },
      { name: "description", content: "Create and manage the offers clients see on their dashboard." },
      { property: "og:title", content: "Offers — LBGS" },
      { property: "og:description", content: "Create and manage the offers clients see on their dashboard." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: OffersPage,
});

const STATUS_LABEL: Record<OfferStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  scheduled: "Scheduled",
  expired: "Expired",
};
const STATUS_VARIANT: Record<OfferStatus, "default" | "secondary" | "outline" | "destructive"> = {
  active: "default",
  inactive: "secondary",
  scheduled: "outline",
  expired: "destructive",
};

function OffersPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listOffers);
  const activeFn = useServerFn(setOfferActive);
  const duplicateFn = useServerFn(duplicateOffer);
  const deleteFn = useServerFn(deleteOffer);

  const { data: offers = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: qk.adminOffers,
    queryFn: async () => withImageLinks(await listFn()),
    refetchInterval: OFFER_REFETCH_MS,
  });

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | OfferStatus>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "text" | "image">("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<OfferWithImage | null>(null);
  const [deleting, setDeleting] = useState<OfferWithImage | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: qk.offers });
  const fail = (fallback: string) => (e: unknown) => toast.error(e instanceof Error ? e.message : fallback);

  const toggle = useMutation({
    mutationFn: (v: { id: string; is_active: boolean }) => activeFn({ data: v }),
    onSuccess: (_r, v) => { refresh(); toast.success(v.is_active ? "Offer activated" : "Offer deactivated"); },
    onError: fail("Couldn't change the offer"),
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => duplicateFn({ data: { id } }),
    onSuccess: () => { refresh(); toast.success("Offer duplicated — the copy is inactive until you switch it on"); },
    onError: fail("Couldn't duplicate the offer"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => { refresh(); toast.success("Offer deleted"); setDeleting(null); },
    onError: fail("Couldn't delete the offer"),
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return offers
      .map((o) => ({ offer: o, status: offerStatus(o) }))
      .filter(({ offer, status }) =>
        (statusFilter === "all" || status === statusFilter) &&
        (typeFilter === "all" || offer.offer_type === typeFilter) &&
        (!q || offer.title.toLowerCase().includes(q) || (offer.description ?? "").toLowerCase().includes(q)),
      );
  }, [offers, search, statusFilter, typeFilter]);

  function openNew() { setEditing(null); setFormOpen(true); }
  function openEdit(o: OfferWithImage) { setEditing(o); setFormOpen(true); }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-semibold sm:text-2xl">Offers</h1>
          <p className="text-sm text-muted-foreground">Promotions shown at the top of every client's dashboard.</p>
        </div>
        <Button onClick={openNew}><Plus className="mr-1 size-4" />New offer</Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search offers" placeholder="Search offers" className="pl-8" value={search}
            onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as "all" | OfferStatus)}>
          <SelectTrigger aria-label="Filter by status" className="sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
            <SelectItem value="scheduled">Scheduled</SelectItem>
            <SelectItem value="expired">Expired</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as "all" | "text" | "image")}>
          <SelectTrigger aria-label="Filter by type" className="sm:w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="text">Text</SelectItem>
            <SelectItem value="image">Image</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          {isError ? (
            <div className="space-y-3 p-8 text-center">
              <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Couldn't load offers."}</p>
              <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-24 pl-4">Preview</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Start</TableHead>
                    <TableHead>End</TableHead>
                    <TableHead className="text-right">Order</TableHead>
                    <TableHead>Active</TableHead>
                    <TableHead className="pr-4 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading && Array.from({ length: 4 }, (_, i) => (
                    <TableRow key={i}>
                      <TableCell className="pl-4"><Skeleton className="h-10 w-20 rounded-md" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-12" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="ml-auto h-4 w-6" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-9 rounded-full" /></TableCell>
                      <TableCell className="pr-4"><Skeleton className="ml-auto h-8 w-24" /></TableCell>
                    </TableRow>
                  ))}
                  {!isLoading && rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                        {offers.length === 0 ? "No offers yet. Create your first one." : "No offers match these filters."}
                      </TableCell>
                    </TableRow>
                  )}
                  {rows.map(({ offer: o, status }) => (
                    <TableRow key={o.id}>
                      <TableCell className="pl-4">
                        {o.offer_type === "image" ? (
                          o.image_src ? (
                            <img src={o.image_src} alt={o.image_alt || o.title} loading="lazy" width={80} height={40}
                              className="h-10 w-20 rounded-md border border-border bg-muted object-cover" />
                          ) : (
                            <span className="grid h-10 w-20 place-items-center rounded-md border border-border bg-muted text-muted-foreground" title="Image missing">
                              <ImageOff className="size-4" />
                            </span>
                          )
                        ) : (
                          <span className="grid h-10 w-20 place-items-center rounded-md border border-border bg-muted text-muted-foreground"
                            style={o.background_color ? { backgroundColor: o.background_color } : undefined} aria-hidden>
                            {!o.background_color && <Type className="size-4" />}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-64">
                        <div className="truncate font-medium">{o.title}</div>
                        {o.cta_label && <div className="truncate text-xs text-muted-foreground">Button: {o.cta_label}</div>}
                      </TableCell>
                      <TableCell>{o.offer_type === "image" ? "Image" : "Text"}</TableCell>
                      <TableCell><Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge></TableCell>
                      <TableCell className="whitespace-nowrap">{o.start_date ? fmtDate(o.start_date) : "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{o.end_date ? fmtDate(o.end_date) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.display_order}</TableCell>
                      <TableCell>
                        <Switch checked={o.is_active} disabled={toggle.isPending}
                          aria-label={o.is_active ? `Deactivate ${o.title}` : `Activate ${o.title}`}
                          onCheckedChange={(v) => toggle.mutate({ id: o.id, is_active: v })} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap pr-4 text-right">
                        <Button size="icon" variant="ghost" aria-label={`Edit ${o.title}`} onClick={() => openEdit(o)}>
                          <Pencil className="size-4" />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label={`Duplicate ${o.title}`} disabled={duplicate.isPending}
                          onClick={() => duplicate.mutate(o.id)}>
                          <Copy className="size-4" />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label={`Delete ${o.title}`} onClick={() => setDeleting(o)}>
                          <Trash2 className="size-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <OfferFormDialog open={formOpen} offer={editing} onOpenChange={setFormOpen} onSaved={refresh} />

      <AlertDialog open={!!deleting} onOpenChange={(v) => { if (!v && !remove.isPending) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this offer?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleting?.title}" will be removed for good and clients will stop seeing it. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(e) => { e.preventDefault(); if (deleting) remove.mutate(deleting.id); }}
            >
              {remove.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
