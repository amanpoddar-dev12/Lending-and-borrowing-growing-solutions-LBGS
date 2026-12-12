import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { listCreditApprovals, reviewCreditApproval } from "@/lib/orders.functions";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { inr, fmtDateTime } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { invalidateFor } from "@/lib/query-mutations";

type Row = Awaited<ReturnType<typeof listCreditApprovals>>[number];
type Pending = { row: Row; action: "approve" | "reject" };

/** Orders held because they exceed the customer's available credit, and the decisions taken on them. */
export function CreditApprovals() {
  const qc = useQueryClient();
  const listFn = useServerFn(listCreditApprovals);
  const reviewFn = useServerFn(reviewCreditApproval);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");

  const { data: rows = [], isLoading, error } = useQuery({ queryKey: qk.creditApprovals, queryFn: () => listFn() });

  const mut = useMutation({
    mutationFn: (p: Pending) => {
      const text = reason.trim();
      return reviewFn({ data: { id: p.row.id, action: p.action, ...(text ? { reason: text } : {}) } });
    },
    onSuccess: (_r, p) => {
      toast.success(p.action === "approve" ? `Order ${p.row.order_number} approved` : `Order ${p.row.order_number} rejected`);
      setPending(null);
      setReason("");
      invalidateFor(qc, "order");
      void qc.invalidateQueries({ queryKey: qk.clients });
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: qk.creditApprovals });
    },
  });

  const waiting = rows.filter((r) => r.decision === "pending");
  const decided = rows.filter((r) => r.decision !== "pending");
  const needsReason = pending?.action === "reject";

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0">
            <h2 className="font-medium">Orders awaiting credit approval</h2>
            <p className="text-sm text-muted-foreground">
              Orders above the customer's available credit. Approving lets the order continue; the credit limit stays the same.
            </p>
          </div>
          {waiting.length > 0 && <Badge className="ml-auto">{waiting.length} waiting</Badge>}
        </div>

        {error && <p className="text-sm text-destructive">Could not load credit requests. {(error as Error).message}</p>}
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {!isLoading && !error && waiting.length === 0 && (
          <p className="text-sm text-muted-foreground">No orders are waiting for credit approval.</p>
        )}

        <div className="grid gap-3 lg:grid-cols-2">
          {waiting.map((r) => (
            <div key={r.id} className="space-y-3 rounded-lg border border-border p-3">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">{r.client_name ?? "Customer"}</div>
                  <div className="text-xs text-muted-foreground">
                    {r.order_number} · {r.employee_name ?? "—"} · {fmtDateTime(r.created_at)}
                  </div>
                </div>
                <div className="shrink-0 text-right font-medium">{inr(r.total_amount)}</div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div><div className="text-muted-foreground">Limit</div><div className="font-medium">{inr(r.credit_limit)}</div></div>
                <div><div className="text-muted-foreground">Used</div><div className="font-medium">{inr(r.used)}</div></div>
                <div><div className="text-muted-foreground">Reserved</div><div className="font-medium">{inr(r.reserved)}</div></div>
                <div><div className="text-muted-foreground">Over by</div><div className="font-medium text-destructive">{inr(r.shortfall)}</div></div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => { setReason(""); setPending({ row: r, action: "reject" }); }}>Reject</Button>
                <Button size="sm" onClick={() => { setReason(""); setPending({ row: r, action: "approve" }); }}>Approve</Button>
              </div>
            </div>
          ))}
        </div>

        {decided.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Approval history</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2 pr-3">Reviewed</th>
                    <th className="py-2 pr-3">Order</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3">Decision</th>
                    <th className="py-2 pr-3">By</th>
                    <th className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {decided.map((r) => (
                    <tr key={r.id} className="border-b border-border/60">
                      <td className="py-2 pr-3 whitespace-nowrap">{r.reviewed_at ? fmtDateTime(r.reviewed_at) : "—"}</td>
                      <td className="py-2 pr-3">{r.order_number}</td>
                      <td className="py-2 pr-3">{r.client_name ?? "—"}</td>
                      <td className="py-2 pr-3 text-right">{inr(r.total_amount)}</td>
                      <td className="py-2 pr-3">
                        <Badge variant={r.decision === "approved" ? "secondary" : "destructive"}>
                          {r.decision === "approved" ? "Approved" : "Rejected"}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3">{r.reviewer_name ?? "—"}</td>
                      <td className="py-2 text-muted-foreground">{r.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>

      <Dialog open={pending !== null} onOpenChange={(o) => { if (!o && !mut.isPending) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {needsReason ? "Reject" : "Approve"} order {pending?.row.order_number}
            </DialogTitle>
            <DialogDescription>
              {needsReason
                ? "The order will be declined and the employee will be told why."
                : "The order continues as usual. The customer's credit limit is not changed."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="credit-reason" className="text-sm font-medium">
              Reason{needsReason ? "" : " (optional)"}
            </label>
            <Textarea id="credit-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={mut.isPending} onClick={() => setPending(null)}>Cancel</Button>
            <Button
              variant={needsReason ? "destructive" : "default"}
              disabled={mut.isPending || (needsReason && !reason.trim())}
              onClick={() => pending && mut.mutate(pending)}
            >
              {mut.isPending ? "Saving…" : needsReason ? "Reject order" : "Approve order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
