import { z } from "zod";

/** Client-safe Order Payments rules, shared by the forms, server functions and tests. */

export const RELIEF_REASONS = [
  { key: "damaged_item", label: "Damaged item" },
  { key: "short_quantity", label: "Short quantity" },
  { key: "price_correction", label: "Price correction" },
  { key: "goodwill_discount", label: "Goodwill discount" },
  { key: "other", label: "Other" },
] as const;
export type ReliefReasonKey = (typeof RELIEF_REASONS)[number]["key"];
const REASON_KEYS = RELIEF_REASONS.map((r) => r.key) as [ReliefReasonKey, ...ReliefReasonKey[]];

export type PaymentStatus = "unpaid" | "partially_paid" | "paid";
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  partially_paid: "Partially Paid",
  paid: "Paid",
};

const money = (n: number) => Math.round(n * 100) / 100;

/** balance_due = original_amount − total_relief − total_paid, never below 0. */
export function balanceDue(original: number, totalRelief: number, totalPaid: number) {
  return Math.max(money(original - totalRelief - totalPaid), 0);
}

export function paymentStatus(row: { total_relief: number; total_paid: number; balance_due: number }): PaymentStatus {
  if (row.balance_due <= 0) return "paid";
  return row.total_paid > 0 || row.total_relief > 0 ? "partially_paid" : "unpaid";
}

/** Returns an error message, or null when the amount can be saved against this balance. */
export function amountError(amount: number, balance: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return "Amount must be greater than 0.";
  if (money(amount) !== amount) return "Use at most 2 decimal places.";
  if (balance <= 0) return "This order is fully paid.";
  if (amount > balance) return "Amount cannot be more than the balance due.";
  return null;
}

/** Returns an error message, or null when the customer-facing reason is complete. */
export function reliefReasonError(category: string, otherText: string): string | null {
  if (!REASON_KEYS.includes(category as ReliefReasonKey)) return "Choose a reason for the customer.";
  if (category === "other" && !otherText.trim()) return 'Type the reason when you choose "Other".';
  return null;
}

const base = {
  orderId: z.string().uuid(),
  expectedVersion: z.number().int().min(0),
  idempotencyKey: z.string().uuid(),
};
const amount = z.number().positive("Amount must be greater than 0.").max(99_999_999);

export const reliefInputSchema = z
  .object({
    ...base,
    amount,
    category: z.enum(REASON_KEYS),
    otherReason: z.string().trim().max(200).default(""),
    internalNote: z.string().trim().max(500).default(""),
  })
  .refine((v) => v.category !== "other" || v.otherReason.length > 0, {
    path: ["otherReason"],
    message: 'Type the reason when you choose "Other".',
  });

export const paymentInputSchema = z.object({
  ...base,
  amount,
  collectedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).default(""),
});

export const reversalInputSchema = z.object({
  kind: z.enum(["relief", "payment"]),
  entryId: z.string().uuid(),
  reason: z.string().trim().min(1, "A reason is required to reverse an entry.").max(300),
  expectedVersion: z.number().int().min(0),
  idempotencyKey: z.string().uuid(),
});

export type OrderPaymentRow = {
  order_id: string;
  order_number: string;
  client_name: string;
  order_date: string;
  order_status: string;
  original_amount: number;
  total_relief: number;
  total_paid: number;
  balance_due: number;
  version: number;
};

export type AdjustmentEntry = {
  id: string;
  type: "relief" | "reversal";
  amount: number;
  customer_reason: string | null;
  customer_reason_category: string | null;
  internal_note: string | null;
  reversal_reason: string | null;
  created_at: string;
  reverses_adjustment_id: string | null;
  created_by_name: string;
};
export type PaymentEntry = {
  id: string;
  amount: number;
  method: string;
  collected_at: string;
  note: string | null;
  reversal_reason: string | null;
  reverses_payment_id: string | null;
  collected_by_name: string;
};
export type AuditEntry = {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  outcome: "success" | "rejected";
  actor_id: string | null;
  actor_name: string;
  actor_role: string | null;
  before_value: Record<string, string | number | boolean | null> | null;
  after_value: Record<string, string | number | boolean | null> | null;
  reason: string | null;
  created_at: string;
  ip_address: string | null;
  user_agent: string | null;
};
export type OrderPaymentDetail = {
  can_manage: boolean;
  order: {
    id: string;
    order_number: string;
    client_name: string;
    order_date: string;
    order_status: string;
    original_amount: number;
    total_relief: number;
    paid_at_delivery: number;
    paid_online: number;
    total_paid: number;
    balance_due: number;
    version: number;
    paid_at: string | null;
    eligible: boolean;
  };
  adjustments: AdjustmentEntry[];
  payments: PaymentEntry[];
  audit: AuditEntry[];
};

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  relief_applied: "Relief applied",
  relief_reversed: "Relief reversed",
  payment_recorded: "Payment recorded",
  payment_reversed: "Payment reversed",
  order_marked_paid: "Order marked Paid",
  order_reopened: "Order reopened",
  relief_rejected: "Relief attempt rejected",
  payment_rejected: "Payment attempt rejected",
  reverse_relief_rejected: "Relief reversal rejected",
  reverse_payment_rejected: "Payment reversal rejected",
};
export const auditActionLabel = (a: string) => AUDIT_ACTION_LABEL[a] ?? a.replace(/_/g, " ");
export const actorRoleLabel = (r: string | null) =>
  r === "admin" ? "Admin" : r === "admin_view_only" ? "View-only admin" : (r ?? "—");

/** Timeline rows visible for the chosen filters; the export uses exactly this list. */
export function filterAudit(
  rows: AuditEntry[],
  f: { action: string; actor: string; from: string; to: string },
) {
  const from = f.from ? new Date(`${f.from}T00:00:00`).getTime() : -Infinity;
  const to = f.to ? new Date(`${f.to}T23:59:59.999`).getTime() : Infinity;
  return rows.filter((r) => {
    const t = new Date(r.created_at).getTime();
    return (
      (f.action === "all" || r.action === f.action) &&
      (f.actor === "all" || r.actor_id === f.actor) &&
      t >= from && t <= to
    );
  });
}

/** What a client may see: built only from customer-safe fields. */
export type CustomerBreakdown = {
  original_amount: number;
  reliefs: { id: string; amount: number; date: string; reason: string; cancelled: boolean }[];
  payments: { id: string; amount: number; date: string; cancelled: boolean }[];
  paid_online: number;
  balance_due: number;
};
