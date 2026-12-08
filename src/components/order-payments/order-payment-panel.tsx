import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Eye, Loader2, Lock, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import {
  applyOrderRelief, getOrderPaymentDetail, recordOrderPayment, reverseOrderEntry,
} from "@/lib/order-payments.functions";
import {
  PAYMENT_STATUS_LABEL, RELIEF_REASONS, actorRoleLabel, amountError, auditActionLabel, balanceDue,
  filterAudit, paymentStatus, reliefReasonError,
  type AdjustmentEntry, type AuditEntry, type OrderPaymentDetail, type PaymentEntry, type PaymentStatus,
} from "@/lib/order-payments";
import { downloadCsv } from "@/lib/csv";
import { fmtDateTime, inr } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const STATUS_VARIANT: Record<PaymentStatus, "default" | "secondary" | "outline"> = {
  unpaid: "outline",
  partially_paid: "secondary",
  paid: "default",
};

type Open =
  | { form: "relief" | "payment"; key: string }
  | { form: "reverse"; key: string; kind: "relief" | "payment"; entryId: string; label: string }
  | null;

const localNow = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function OrderPaymentPanel({ orderId, onClose }: { orderId: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const detailFn = useServerFn(getOrderPaymentDetail);
  const [open, setOpen] = useState<Open>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: qk.orderPaymentDetail(orderId),
    queryFn: () => detailFn({ data: { orderId: orderId! } }),
    enabled: !!orderId,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: qk.orderPayments });
  const start = (o: Exclude<Open, null> extends infer T ? (T extends { key: string } ? Omit<T, "key"> : never) : never) =>
    setOpen({ ...o, key: crypto.randomUUID() } as Open);

  const order = data?.order;
  const status = order ? paymentStatus(order) : "unpaid";
  const locked = !!order && order.balance_due <= 0;

  return (
    <Sheet open={!!orderId} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        {isLoading || (!data && !isError) ? (
          <div className="space-y-4 pt-8" aria-busy="true">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : isError || !data || !order ? (
          <div className="space-y-3 pt-8 text-sm">
            <SheetTitle>Order payments</SheetTitle>
            <p className="text-destructive">{error instanceof Error ? error.message : "This order could not be loaded."}</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
          </div>
        ) : (
          <div className="space-y-6 pb-6">
            <SheetHeader className="space-y-2 text-left">
              <div className="flex flex-wrap items-center gap-3">
                <SheetTitle className="font-display">{order.order_number}</SheetTitle>
                <Badge variant={STATUS_VARIANT[status]}>{PAYMENT_STATUS_LABEL[status]}</Badge>
              </div>
              <SheetDescription>{order.client_name}</SheetDescription>
            </SheetHeader>

            <section aria-label="Summary" className="space-y-3">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Figure label="Original amount" value={inr(order.original_amount)} />
                <Figure label="Total relief" value={inr(order.total_relief)} />
                <Figure
                  label="Total paid"
                  value={inr(order.total_paid)}
                  sub={order.paid_online > 0 ? `${inr(order.paid_online)} verified online` : undefined}
                />
                <Figure label="Balance due" value={inr(order.balance_due)} highlight />
              </dl>
              {!data.can_manage ? (
                <p className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  <Eye className="size-4 shrink-0" /> You have view-only access. You can see everything but cannot make changes.
                </p>
              ) : !order.eligible ? (
                <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  This order has not been approved yet, so relief and payments are not open.
                </p>
              ) : locked ? (
                <p className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  <Lock className="size-4 shrink-0" /> This order is Paid. Relief and payment forms are locked.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => start({ form: "relief" })}>Apply relief</Button>
                  <Button variant="outline" onClick={() => start({ form: "payment" })}>Record payment</Button>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Relief history</h3>
              <ReliefHistory
                rows={data.adjustments}
                canManage={data.can_manage}
                onReverse={(a) => start({ form: "reverse", kind: "relief", entryId: a.id, label: `relief of ${inr(a.amount)}` })}
              />
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Payment history</h3>
              <PaymentHistory
                rows={data.payments}
                paidOnline={order.paid_online}
                canManage={data.can_manage}
                onReverse={(p) => start({ form: "reverse", kind: "payment", entryId: p.id, label: `payment of ${inr(p.amount)}` })}
              />
            </section>

            <AuditTimeline rows={data.audit} orderNumber={order.order_number} />
          </div>
        )}

        {data && order && open?.form === "relief" && (
          <ReliefDialog detail={data} saveKey={open.key} onClose={() => setOpen(null)} onSaved={refresh} />
        )}
        {data && order && open?.form === "payment" && (
          <PaymentDialog detail={data} saveKey={open.key} onClose={() => setOpen(null)} onSaved={refresh} />
        )}
        {data && order && open?.form === "reverse" && (
          <ReverseDialog
            version={order.version}
            saveKey={open.key}
            kind={open.kind}
            entryId={open.entryId}
            label={open.label}
            onClose={() => setOpen(null)}
            onSaved={refresh}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Figure({ label, value, sub, highlight }: { label: string; value: string; sub?: string | undefined; highlight?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${highlight ? "border-primary bg-primary/10" : "border-border"}`}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`mt-1 font-display tabular-nums ${highlight ? "text-lg font-bold" : "text-base font-semibold"}`}>{value}</dd>
      {sub && <dd className="mt-0.5 text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function ReverseButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={onClick} aria-label={label}>
      <RotateCcw className="mr-1 size-3" /> Reverse
    </Button>
  );
}

function ReliefHistory({
  rows, canManage, onReverse,
}: { rows: AdjustmentEntry[]; canManage: boolean; onReverse: (a: AdjustmentEntry) => void }) {
  const reversals = new Map(rows.filter((r) => r.reverses_adjustment_id).map((r) => [r.reverses_adjustment_id!, r]));
  const reliefs = rows.filter((r) => r.type === "relief");
  if (reliefs.length === 0) return <p className="text-sm text-muted-foreground">No relief has been given on this order.</p>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {reliefs.map((a) => {
        const rev = reversals.get(a.id);
        return (
          <li key={a.id} className="space-y-1 px-3 py-2 text-sm">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <div className="min-w-0">
                <div className={`font-medium ${rev ? "text-muted-foreground line-through" : ""}`}>
                  {inr(a.amount)} · {a.customer_reason}
                </div>
                <div className="text-xs text-muted-foreground">{a.created_by_name} · {fmtDateTime(a.created_at)}</div>
              </div>
              {rev ? <Badge variant="outline">Reversed</Badge> : canManage && (
                <ReverseButton onClick={() => onReverse(a)} label={`Reverse relief of ${inr(a.amount)}`} />
              )}
            </div>
            {a.internal_note && (
              <p className="text-xs"><span className="font-medium">Internal note:</span> {a.internal_note}</p>
            )}
            {rev && (
              <p className="rounded bg-muted/50 px-2 py-1 text-xs">
                Reversed by {rev.created_by_name} on {fmtDateTime(rev.created_at)} — {rev.reversal_reason}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PaymentHistory({
  rows, paidOnline, canManage, onReverse,
}: { rows: PaymentEntry[]; paidOnline: number; canManage: boolean; onReverse: (p: PaymentEntry) => void }) {
  const reversals = new Map(rows.filter((r) => r.reverses_payment_id).map((r) => [r.reverses_payment_id!, r]));
  const payments = rows.filter((r) => !r.reverses_payment_id);
  if (payments.length === 0 && paidOnline <= 0) {
    return <p className="text-sm text-muted-foreground">No payments have been recorded on this order.</p>;
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {payments.map((p) => {
        const rev = reversals.get(p.id);
        return (
          <li key={p.id} className="space-y-1 px-3 py-2 text-sm">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <div className="min-w-0">
                <div className={`font-medium ${rev ? "text-muted-foreground line-through" : ""}`}>
                  {inr(p.amount)} · Cash on delivery
                </div>
                <div className="text-xs text-muted-foreground">
                  Collected {fmtDateTime(p.collected_at)} · recorded by {p.collected_by_name}
                </div>
              </div>
              {rev ? <Badge variant="outline">Reversed</Badge> : canManage && (
                <ReverseButton onClick={() => onReverse(p)} label={`Reverse payment of ${inr(p.amount)}`} />
              )}
            </div>
            {p.note && <p className="text-xs"><span className="font-medium">Note:</span> {p.note}</p>}
            {rev && (
              <p className="rounded bg-muted/50 px-2 py-1 text-xs">
                Reversed by {rev.collected_by_name} on {fmtDateTime(rev.collected_at)} — {rev.reversal_reason}
              </p>
            )}
          </li>
        );
      })}
      {paidOnline > 0 && (
        <li className="px-3 py-2 text-sm">
          <div className="font-medium">{inr(paidOnline)} · Verified online payments</div>
          <div className="text-xs text-muted-foreground">Approved on the Payment verification page</div>
        </li>
      )}
    </ul>
  );
}

function AuditTimeline({ rows, orderNumber }: { rows: AuditEntry[]; orderNumber: string }) {
  const [action, setAction] = useState("all");
  const [actor, setActor] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [exporting, setExporting] = useState(false);

  const actions = useMemo(() => [...new Set(rows.map((r) => r.action))], [rows]);
  const actors = useMemo(
    () => [...new Map(rows.filter((r) => r.actor_id).map((r) => [r.actor_id!, r.actor_name])).entries()],
    [rows],
  );
  const visible = useMemo(() => filterAudit(rows, { action, actor, from, to }), [rows, action, actor, from, to]);

  async function exportLog() {
    if (visible.length === 0) return toast.error("There are no audit entries to export for these filters.");
    setExporting(true);
    try {
      await downloadCsv(
        `order-payments-audit-${orderNumber}-${from || "start"}-to-${to || "today"}`,
        visible.map((r) => ({
          date_time: fmtDateTime(r.created_at),
          order: orderNumber,
          event: auditActionLabel(r.action),
          result: r.outcome === "rejected" ? "Rejected" : "Done",
          by: r.actor_name,
          role: actorRoleLabel(r.actor_role),
          reason: r.reason ?? "",
          balance_before: money(r.before_value),
          balance_after: money(r.after_value),
          ip_address: r.ip_address ?? "",
          device: r.user_agent ?? "",
        })),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="space-y-3" aria-label="Audit timeline">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Audit timeline</h3>
        <Button variant="outline" size="sm" onClick={exportLog} disabled={exporting}>
          {exporting ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Download className="mr-1 size-4" />}
          Export audit log
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Select value={action} onValueChange={setAction}>
          <SelectTrigger aria-label="Filter by event type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {actions.map((a) => <SelectItem key={a} value={a}>{auditActionLabel(a)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={actor} onValueChange={setActor}>
          <SelectTrigger aria-label="Filter by person"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everyone</SelectItem>
            {actors.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="space-y-1">
          <Label htmlFor="audit-from" className="text-xs text-muted-foreground">From</Label>
          <Input id="audit-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="audit-to" className="text-xs text-muted-foreground">To</Label>
          <Input id="audit-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {rows.length === 0 ? "Nothing has happened on this order yet." : "No events match these filters."}
        </p>
      ) : (
        <ol className="relative space-y-4 border-l border-border pl-4" data-testid="audit-timeline">
          {visible.map((r) => (
            <li key={r.id} className="relative text-sm">
              <span className={`absolute -left-[21px] top-1.5 size-2 rounded-full ${r.outcome === "rejected" ? "bg-destructive" : "bg-primary"}`} />
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{auditActionLabel(r.action)}</span>
                {attempted(r) && <span className="tabular-nums">{attempted(r)}</span>}
                {r.outcome === "rejected" && <Badge variant="destructive">Rejected</Badge>}
              </div>
              <div className="text-xs text-muted-foreground">
                {r.actor_name} ({actorRoleLabel(r.actor_role)}) · {fmtDateTime(r.created_at)}
              </div>
              {r.reason && <p className="mt-0.5 text-xs">{r.reason}</p>}
              {(money(r.before_value) !== "" || money(r.after_value) !== "") && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Balance: {show(r.before_value)} → {r.outcome === "rejected" ? "unchanged" : show(r.after_value)}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const money = (v: AuditEntry["before_value"]) => {
  const b = v?.["balance_due"];
  return b == null ? "" : Number(b);
};
const show = (v: AuditEntry["before_value"]) => {
  const m = money(v);
  return m === "" ? "—" : inr(m);
};
const attempted = (r: AuditEntry) => {
  const a = r.after_value?.["amount"] ?? r.after_value?.["attempted_amount"];
  return a == null ? "" : inr(Number(a));
};

type FormProps = { detail: OrderPaymentDetail; saveKey: string; onClose: () => void; onSaved: () => void };

/** A failed save reloads the order so the admin sees the latest balance. */
function useSave(fn: () => Promise<unknown>, done: string, onClose: () => void, onSaved: () => void) {
  return useMutation<unknown, Error, void>({
    mutationFn: () => fn(),
    onSuccess: () => {
      toast.success(done);
      onSaved();
      onClose();
    },
    onError: (e) => {
      toast.error(e instanceof Error ? e.message : "This could not be saved. Please try again.");
      onSaved();
    },
  });
}

function ReliefDialog({ detail, saveKey, onClose, onSaved }: FormProps) {
  const { order } = detail;
  const saveFn = useServerFn(applyOrderRelief);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [other, setOther] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const value = Number(amount);
  const amtErr = amount.trim() === "" ? "Enter the relief amount." : amountError(value, order.balance_due);
  const reasonErr = reliefReasonError(category, other);
  const newBalance = balanceDue(order.original_amount, order.total_relief + (amtErr ? 0 : value), order.total_paid);

  const save = useSave(
    () => saveFn({ data: {
      orderId: order.id, expectedVersion: order.version, idempotencyKey: saveKey, amount: value,
      category: category as (typeof RELIEF_REASONS)[number]["key"], otherReason: category === "other" ? other : "",
      internalNote: note,
    } }),
    "Relief applied", onClose, onSaved,
  );

  return (
    <Dialog open onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent>
        {confirming ? (
          <>
            <DialogHeader>
              <DialogTitle>Confirm relief</DialogTitle>
              <DialogDescription>Check the figures before saving. A relief cannot be edited afterwards, only reversed.</DialogDescription>
            </DialogHeader>
            <dl className="divide-y divide-border rounded-lg border border-border text-sm">
              <Line label="Original amount" value={inr(order.original_amount)} />
              <Line label="Total relief so far" value={inr(order.total_relief)} />
              <Line label="This new relief" value={`− ${inr(value)}`} />
              <Line label="New balance due" value={inr(newBalance)} strong />
            </dl>
            <DialogFooter>
              <Button variant="outline" disabled={save.isPending} onClick={() => setConfirming(false)}>Back</Button>
              <Button disabled={save.isPending} onClick={() => save.mutate()}>
                {save.isPending && <Loader2 className="mr-1 size-4 animate-spin" />} Confirm relief
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (!amtErr && !reasonErr) setConfirming(true);
            }}
          >
            <DialogHeader>
              <DialogTitle>Apply relief</DialogTitle>
              <DialogDescription>Balance due is {inr(order.balance_due)}.</DialogDescription>
            </DialogHeader>
            <Field id="relief-amount" label="Relief amount" error={touched ? amtErr : null}>
              <Input id="relief-amount" type="number" inputMode="decimal" min="0" step="0.01" value={amount}
                aria-invalid={touched && !!amtErr} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field id="relief-reason" label="Reason shown to the customer" error={touched && !other.trim() || touched && !category ? reasonErr : null}>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="relief-reason"><SelectValue placeholder="Choose a reason" /></SelectTrigger>
                <SelectContent>
                  {RELIEF_REASONS.map((r) => <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
              {category === "other" && (
                <Input className="mt-2" aria-label="Other reason" placeholder="Type the reason" maxLength={200}
                  value={other} onChange={(e) => setOther(e.target.value)} />
              )}
            </Field>
            <Field id="relief-note" label="Internal note (optional, admins only)" error={null}>
              <Textarea id="relief-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit">Review relief</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PaymentDialog({ detail, saveKey, onClose, onSaved }: FormProps) {
  const { order } = detail;
  const saveFn = useServerFn(recordOrderPayment);
  const [amount, setAmount] = useState("");
  const [when, setWhen] = useState(localNow);
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);

  const value = Number(amount);
  const amtErr = amount.trim() === "" ? "Enter the amount collected." : amountError(value, order.balance_due);
  const at = new Date(when);
  const whenErr = Number.isNaN(at.getTime()) ? "Choose the date and time." : at.getTime() > Date.now() + 300_000 ? "Payment time cannot be in the future." : null;

  const save = useSave(
    () => saveFn({ data: {
      orderId: order.id, expectedVersion: order.version, idempotencyKey: saveKey, amount: value,
      collectedAt: at.toISOString(), note,
    } }),
    "Payment recorded", onClose, onSaved,
  );

  return (
    <Dialog open onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!amtErr && !whenErr) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Record payment</DialogTitle>
            <DialogDescription>Cash collected at delivery. Balance due is {inr(order.balance_due)}.</DialogDescription>
          </DialogHeader>
          <Field id="pay-amount" label="Amount collected" error={touched ? amtErr : null}>
            <Input id="pay-amount" type="number" inputMode="decimal" min="0" step="0.01" value={amount}
              aria-invalid={touched && !!amtErr} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field id="pay-when" label="Date and time" error={touched ? whenErr : null}>
            <Input id="pay-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </Field>
          <Field id="pay-note" label="Note (optional)" error={null}>
            <Textarea id="pay-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-1 size-4 animate-spin" />} Save payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReverseDialog({
  version, saveKey, kind, entryId, label, onClose, onSaved,
}: {
  version: number; saveKey: string; kind: "relief" | "payment"; entryId: string; label: string;
  onClose: () => void; onSaved: () => void;
}) {
  const saveFn = useServerFn(reverseOrderEntry);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const err = reason.trim() ? null : "A reason is required to reverse an entry.";
  const save = useSave(
    () => saveFn({ data: { kind, entryId, reason, expectedVersion: version, idempotencyKey: saveKey } }),
    kind === "relief" ? "Relief reversed" : "Payment reversed", onClose, onSaved,
  );
  return (
    <Dialog open onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!err) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Reverse {label}</DialogTitle>
            <DialogDescription>
              The original entry stays in the history, marked as reversed, and the amount goes back onto the balance due.
            </DialogDescription>
          </DialogHeader>
          <Field id="reverse-reason" label="Reason for reversal" error={touched ? err : null}>
            <Textarea id="reverse-reason" rows={3} maxLength={300} value={reason} aria-invalid={touched && !!err}
              onChange={(e) => setReason(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-1 size-4 animate-spin" />} Reverse entry
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ id, label, error, children }: { id: string; label: string; error: string | null | false; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between px-3 py-2 ${strong ? "bg-muted/40 font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
