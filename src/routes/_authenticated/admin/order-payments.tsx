import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Search, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  listOrderPaymentAccess, listOrderPayments, setOrderPaymentViewOnly,
} from "@/lib/order-payments.functions";
import { PAYMENT_STATUS_LABEL, paymentStatus } from "@/lib/order-payments";
import { fmtDate, inr } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { OrderPaymentPanel, STATUS_VARIANT } from "@/components/order-payments/order-payment-panel";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/admin/order-payments")({
  head: () => ({
    meta: [
      { title: "Order payments — LBGS" },
      { name: "description", content: "Give relief on orders, record payments collected at delivery and review the audit trail." },
      { property: "og:title", content: "Order payments — LBGS" },
      { property: "og:description", content: "Give relief on orders, record payments collected at delivery and review the audit trail." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: OrderPaymentsPage,
});

type StatusFilter = "outstanding" | "all" | "unpaid" | "partially_paid" | "paid";

function OrderPaymentsPage() {
  const listFn = useServerFn(listOrderPayments);
  const { data: rows = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: qk.orderPaymentList,
    queryFn: () => listFn(),
  });

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("outstanding");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromT = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
    const toT = to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity;
    return rows.filter((r) => {
      const s = paymentStatus(r);
      const t = new Date(r.order_date).getTime();
      return (
        (!q || r.order_number.toLowerCase().includes(q) || r.client_name.toLowerCase().includes(q)) &&
        (status === "all" || (status === "outstanding" ? s !== "paid" : s === status)) &&
        t >= fromT && t <= toT
      );
    });
  }, [rows, search, status, from, to]);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold">Order payments</h1>
          <p className="text-sm text-muted-foreground">
            Give relief on an order and record what the customer pays at delivery. Every change is kept in the audit trail.
          </p>
        </div>
        <Button variant="outline" size="sm" className="shrink-0" onClick={() => setAccessOpen(true)}>
          <ShieldCheck className="mr-1 size-4" /> Access
        </Button>
      </header>

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="op-search" className="text-xs text-muted-foreground">Search</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input id="op-search" className="pl-8" placeholder="Order ID or customer name" value={search}
                onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="op-status" className="text-xs text-muted-foreground">Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
              <SelectTrigger id="op-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="outstanding">With a balance due</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="partially_paid">Partially Paid</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="all">All orders</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="op-from" className="text-xs text-muted-foreground">Order date from</Label>
            <Input id="op-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="op-to" className="text-xs text-muted-foreground">Order date to</Label>
            <Input id="op-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4" aria-busy="true">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : isError ? (
            <div className="space-y-3 p-6 text-sm">
              <p className="text-destructive">{error instanceof Error ? error.message : "Orders could not be loaded."}</p>
              <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
            </div>
          ) : visible.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {rows.length === 0 ? "There are no approved orders yet." : "No orders match these filters."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Order ID</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Order date</TableHead>
                    <TableHead className="text-right">Original amount</TableHead>
                    <TableHead className="text-right">Total relief</TableHead>
                    <TableHead className="text-right">Total paid</TableHead>
                    <TableHead className="text-right">Balance due</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((r) => {
                    const s = paymentStatus(r);
                    return (
                      <TableRow key={r.order_id} className="cursor-pointer" onClick={() => setSelected(r.order_id)}>
                        <TableCell>
                          <button type="button" className="font-medium underline-offset-2 hover:underline focus-visible:underline"
                            aria-label={`Open ${r.order_number}`}>
                            {r.order_number}
                          </button>
                        </TableCell>
                        <TableCell className="max-w-56 truncate">{r.client_name}</TableCell>
                        <TableCell className="whitespace-nowrap">{fmtDate(r.order_date)}</TableCell>
                        <TableCell className="text-right tabular-nums">{inr(r.original_amount)}</TableCell>
                        <TableCell className="text-right tabular-nums">{inr(r.total_relief)}</TableCell>
                        <TableCell className="text-right tabular-nums">{inr(r.total_paid)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{inr(r.balance_due)}</TableCell>
                        <TableCell><Badge variant={STATUS_VARIANT[s]}>{PAYMENT_STATUS_LABEL[s]}</Badge></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <OrderPaymentPanel orderId={selected} onClose={() => setSelected(null)} />
      {accessOpen && <AccessDialog onClose={() => setAccessOpen(false)} />}
    </div>
  );
}

function AccessDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listOrderPaymentAccess);
  const setFn = useServerFn(setOrderPaymentViewOnly);
  const { data, isLoading, isError } = useQuery({ queryKey: qk.orderPaymentAccess, queryFn: () => listFn() });
  const change = useMutation({
    mutationFn: (v: { userId: string; viewOnly: boolean }) => setFn({ data: v }),
    onSuccess: (_r, v) => toast.success(v.viewOnly ? "Set to view-only" : "Set to full access"),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Access could not be changed."),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orderPayments }),
  });

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Who can make changes</DialogTitle>
          <DialogDescription>
            View-only admins can see balances, history and the audit trail, but cannot give relief, record payments or reverse anything.
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : isError || !data ? (
          <p className="text-sm text-destructive">The admin list could not be loaded.</p>
        ) : (
          <>
            {!data.canManage && (
              <p className="text-sm text-muted-foreground">You have view-only access, so you cannot change these settings.</p>
            )}
            <ul className="divide-y divide-border rounded-lg border border-border">
              {data.admins.map((a) => (
                <li key={a.user_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{a.name}{a.user_id === data.me ? " (you)" : ""}</div>
                    <div className="text-xs text-muted-foreground">{a.view_only ? "View only" : "Full access"}</div>
                  </div>
                  <Switch
                    checked={a.view_only}
                    disabled={!data.canManage || a.user_id === data.me || change.isPending}
                    aria-label={`View only for ${a.name}`}
                    onCheckedChange={(v) => change.mutate({ userId: a.user_id, viewOnly: v })}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
