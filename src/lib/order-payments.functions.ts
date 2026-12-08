import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  balanceDue, paymentInputSchema, reliefInputSchema, reversalInputSchema,
  type CustomerBreakdown, type OrderPaymentDetail, type OrderPaymentRow,
} from "@/lib/order-payments";

type Ctx = { supabase: any; userId: string };

async function requireAdmin(ctx: Ctx) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Error("Only an admin can open Order Payments.");
}

/** Who is calling, for the audit trail. */
async function requestOrigin() {
  const { getRequestHeader } = await import("@tanstack/react-start/server");
  const ip = getRequestHeader("cf-connecting-ip") ?? getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim();
  const ua = getRequestHeader("user-agent")?.slice(0, 300);
  return { ...(ip ? { _ip: ip } : {}), ...(ua ? { _user_agent: ua } : {}) };
}

/** The database decides, logs and answers; a refusal becomes a readable error. */
async function runAction(ctx: Ctx, args: Record<string, unknown>) {
  const { data, error } = await ctx.supabase.rpc("order_payment_action", {
    _order_id: null, _target_id: null, _amount: null, _category: null, _reason: null, _note: null,
    _collected_at: null, ...args, ...(await requestOrigin()),
  });
  if (error) throw new Error(error.message);
  const res = data as { ok: boolean; message?: string; version: number; balance_due?: number; paid?: boolean };
  if (!res.ok) throw new Error(res.message ?? "This could not be saved.");
  return { version: res.version, balanceDue: res.balance_due ?? null, paid: !!res.paid };
}

const num = (v: unknown) => Number(v ?? 0);

export const listOrderPayments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data, error } = await context.supabase.rpc("admin_order_payment_list");
    if (error) throw new Error(error.message);
    return ((data ?? []) as any[]).map((r) => ({
      ...r,
      original_amount: num(r.original_amount),
      total_relief: num(r.total_relief),
      total_paid: num(r.total_paid),
      balance_due: num(r.balance_due),
    })) as OrderPaymentRow[];
  });

export const getOrderPaymentDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orderId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { data: detail, error } = await context.supabase.rpc("admin_order_payment_detail", { _order_id: data.orderId });
    if (error) throw new Error(error.message);
    return detail as OrderPaymentDetail;
  });

export const applyOrderRelief = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => reliefInputSchema.parse(d))
  .handler(async ({ data, context }) =>
    runAction(context, {
      _action: "relief", _order_id: data.orderId, _amount: data.amount, _category: data.category,
      _reason: data.otherReason || null, _note: data.internalNote || null,
      _expected_version: data.expectedVersion, _idempotency_key: data.idempotencyKey,
    }),
  );

export const recordOrderPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => paymentInputSchema.parse(d))
  .handler(async ({ data, context }) =>
    runAction(context, {
      _action: "payment", _order_id: data.orderId, _amount: data.amount, _collected_at: data.collectedAt,
      _note: data.note || null, _expected_version: data.expectedVersion, _idempotency_key: data.idempotencyKey,
    }),
  );

export const reverseOrderEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => reversalInputSchema.parse(d))
  .handler(async ({ data, context }) =>
    runAction(context, {
      _action: data.kind === "relief" ? "reverse_relief" : "reverse_payment", _target_id: data.entryId,
      _reason: data.reason, _expected_version: data.expectedVersion, _idempotency_key: data.idempotencyKey,
    }),
  );

export const listOrderPaymentAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data, error } = await context.supabase.rpc("admin_order_payment_access");
    if (error) throw new Error(error.message);
    const { data: mine } = await context.supabase.rpc("can_manage_order_payments", { _user_id: context.userId });
    return {
      me: context.userId,
      canManage: !!mine,
      admins: (data ?? []) as { user_id: string; name: string; view_only: boolean }[],
    };
  });

export const setOrderPaymentViewOnly = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: z.string().uuid(), viewOnly: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: raw, error } = await context.supabase.rpc("set_order_payment_view_only", {
      _user_id: data.userId, _view_only: data.viewOnly, ...(await requestOrigin()),
    });
    if (error) throw new Error(error.message);
    const res = raw as { ok?: boolean; message?: string } | null;
    if (!res?.ok) throw new Error(res?.message ?? "Access could not be changed.");
    return { ok: true };
  });

/** Relief given and payments collected since the 1st of this month (India time), net of reversals. */
export const getOrderPaymentMonthTotals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const ym = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date());
    const start = `${ym}-01T00:00:00+05:30`;
    const [adj, pay] = await Promise.all([
      context.supabase.from("order_adjustments").select("type, amount").gte("created_at", start),
      context.supabase.from("order_delivery_payments").select("amount, reverses_payment_id").gte("collected_at", start),
    ]);
    if (adj.error) throw new Error(adj.error.message);
    if (pay.error) throw new Error(pay.error.message);
    const relief = (adj.data ?? []).reduce((s: number, r: any) => s + (r.type === "relief" ? 1 : -1) * num(r.amount), 0);
    const paid = (pay.data ?? []).reduce((s: number, r: any) => s + (r.reverses_payment_id ? -1 : 1) * num(r.amount), 0);
    return { relief, paid };
  });

/**
 * The client's own read-only breakdown. Runs as the signed-in user, so the
 * database only returns their own orders and only the customer-safe columns.
 */
export const getMyOrderBreakdown = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orderId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<CustomerBreakdown | null> => {
    const sb = context.supabase as any;
    const [order, adj, pay, online] = await Promise.all([
      sb.from("orders").select("id, total_amount").eq("id", data.orderId).maybeSingle(),
      sb.from("order_adjustments")
        .select("id, type, amount, customer_reason, created_at, reverses_adjustment_id")
        .eq("order_id", data.orderId).order("created_at"),
      sb.from("order_delivery_payments")
        .select("id, amount, collected_at, reverses_payment_id")
        .eq("order_id", data.orderId).order("collected_at"),
      sb.from("order_payments").select("amount").eq("order_id", data.orderId).eq("status", "verified"),
    ]);
    if (order.error || adj.error || pay.error) throw new Error("The payment summary could not be loaded.");
    if (!order.data) return null;
    const adjRows = (adj.data ?? []) as any[];
    const payRows = (pay.data ?? []) as any[];
    const cancelledReliefs = new Set(adjRows.map((r) => r.reverses_adjustment_id).filter(Boolean));
    const cancelledPays = new Set(payRows.map((r) => r.reverses_payment_id).filter(Boolean));
    const reliefs = adjRows.filter((r) => r.type === "relief").map((r) => ({
      id: r.id as string, amount: num(r.amount), date: r.created_at as string,
      reason: (r.customer_reason as string) ?? "Discount", cancelled: cancelledReliefs.has(r.id),
    }));
    const payments = payRows.filter((r) => !r.reverses_payment_id).map((r) => ({
      id: r.id as string, amount: num(r.amount), date: r.collected_at as string, cancelled: cancelledPays.has(r.id),
    }));
    const paidOnline = ((online.data ?? []) as any[]).reduce((s, r) => s + num(r.amount), 0);
    const live = <T extends { amount: number; cancelled: boolean }>(xs: T[]) =>
      xs.filter((x) => !x.cancelled).reduce((s, x) => s + x.amount, 0);
    const original = num(order.data.total_amount);
    return {
      original_amount: original,
      reliefs,
      payments,
      paid_online: paidOnline,
      balance_due: balanceDue(original, live(reliefs), live(payments) + paidOnline),
    };
  });
