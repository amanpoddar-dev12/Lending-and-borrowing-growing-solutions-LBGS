import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMyOrderBreakdown } from "@/lib/order-payments.functions";
import { fmtDate, inr } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { Skeleton } from "@/components/ui/skeleton";

/** Read-only payment summary for the client. There is nothing to press here by design. */
export function CustomerPaymentBreakdown({ orderId }: { orderId: string }) {
  const fn = useServerFn(getMyOrderBreakdown);
  const { data, isLoading, isError } = useQuery({
    queryKey: qk.orderPaymentBreakdown(orderId),
    queryFn: () => fn({ data: { orderId } }),
  });

  if (isLoading) return <Skeleton className="h-28 w-full" />;
  if (isError) return <p className="text-sm text-muted-foreground">Your payment summary could not be loaded right now.</p>;
  if (!data) return null;

  return (
    <section className="space-y-2" aria-label="Payment summary">
      <h3 className="text-sm font-medium">Payment summary</h3>
      <dl className="divide-y divide-border/60 rounded-lg border border-border text-sm">
        <Row label="Original amount" value={inr(data.original_amount)} />
        {data.reliefs.map((r) => (
          <Row
            key={r.id}
            label={`Discount applied: ${r.reason}`}
            sub={r.cancelled ? `${fmtDate(r.date)} · cancelled` : fmtDate(r.date)}
            value={`− ${inr(r.amount)}`}
            cancelled={r.cancelled}
          />
        ))}
        {data.payments.map((p) => (
          <Row
            key={p.id}
            label="Payment received"
            sub={p.cancelled ? `${fmtDate(p.date)} · cancelled` : fmtDate(p.date)}
            value={`− ${inr(p.amount)}`}
            cancelled={p.cancelled}
          />
        ))}
        {data.paid_online > 0 && <Row label="Payments you sent us (verified)" value={`− ${inr(data.paid_online)}`} />}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-b-lg bg-primary/10 px-3 py-3">
          <dt className="font-semibold">{data.balance_due > 0 ? "Balance still to pay" : "Fully paid — thank you"}</dt>
          <dd className="font-display text-lg font-bold tabular-nums">{inr(data.balance_due)}</dd>
        </div>
      </dl>
    </section>
  );
}

function Row({ label, sub, value, cancelled }: { label: string; sub?: string; value: string; cancelled?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 px-3 py-2">
      <dt className="min-w-0">
        <div className={`break-words ${cancelled ? "text-muted-foreground line-through" : ""}`}>{label}</div>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </dt>
      <dd className={`tabular-nums ${cancelled ? "text-muted-foreground line-through" : ""}`}>{value}</dd>
    </div>
  );
}
