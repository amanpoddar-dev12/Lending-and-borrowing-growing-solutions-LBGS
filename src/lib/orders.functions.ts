import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requirePermission } from "./permission-guard";

export const listOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("orders")
      .select("id, order_number, client_id, employee_id, order_date, delivery_date, status, total_amount, notes, change_request, created_at, updated_at, clients(business_name), profiles:employee_id(name)")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getOrder = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: order } = await context.supabase
      .from("orders")
      .select("*, clients(id, business_name, phone, email), order_items(*), profiles:employee_id(name)")
      .eq("id", data.id)
      .maybeSingle();
    return order;
  });

const orderItemSchema = z.object({
  product_name: z.string().min(1),
  product_code: z.string().optional().nullable(),
  quantity: z.number().positive(),
  rate: z.number().nonnegative(),
});

const createOrderSchema = z.object({
  client_id: z.string().uuid(),
  employee_id: z.string().uuid().optional().nullable(),
  delivery_date: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(orderItemSchema).min(1),
});

export const createOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => createOrderSchema.parse(d))
  .handler(async ({ data, context }) => {
    await requirePermission(context, "orders.create", "create orders");
    const { supabase, userId } = context;
    const total = data.items.reduce((s, i) => s + i.quantity * i.rate, 0);

    // Check role
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
    const { data: isEmp } = await supabase.rpc("has_role", { _user_id: userId, _role: "employee" });

    let status: "pending" | "confirmed" = "confirmed";
    let employee_id = data.employee_id ?? null;

    // Admins can punch orders too; the order is recorded against the admin
    // unless they explicitly assign it to an employee.
    if (isAdmin && !employee_id) employee_id = userId;

    if (isEmp && !isAdmin) {
      employee_id = userId;
      // Check limits
      const { data: emp } = await supabase.from("employee_profiles").select("max_order_value, order_limit").eq("id", userId).maybeSingle();
      const totalQty = data.items.reduce((s, i) => s + i.quantity, 0);
      if (emp && (total > Number(emp.max_order_value) || totalQty > emp.order_limit)) {
        status = "pending"; // needs admin approval
      }
    }

    const { data: order, error } = await supabase
      .from("orders")
      .insert({ client_id: data.client_id, employee_id, delivery_date: data.delivery_date, notes: data.notes, total_amount: total, status })
      .select()
      .single();
    if (error) throw new Error(error.message);

    const items = data.items.map((i) => ({ ...i, order_id: order.id, amount: i.quantity * i.rate }));
    await supabase.from("order_items").insert(items);

    // Auto-route straight to the client for approval. Orders that tripped the
    // employee limit stay "pending" so admin approval still happens first.
    // An order over the customer's available credit is held by the database
    // until an admin decides, so it is not sent to the client yet.
    const heldForCredit = (order.status as string) === "pending_credit_approval";
    let autoSubmitted = false;
    if (status === "confirmed" && !heldForCredit) {
      const { error: submitError } = await supabase.rpc("submit_order_for_client", { p_id: order.id });
      if (!submitError) {
        autoSubmitted = true;
        order.status = "pending_client";
      }
    }

    // Notify client (the approval RPC already notifies when auto-submitted).
    const { data: cli } = await supabase.from("clients").select("user_id, business_name").eq("id", data.client_id).maybeSingle();
    if (cli?.user_id && !autoSubmitted && !heldForCredit) {
      await supabase.from("notifications").insert({
        user_id: cli.user_id, type: "order", title: "New order received",
        message: `Order ${order.order_number} pending your review`, reference_id: order.id,
      });
    }

    await supabase.from("audit_logs").insert({
      actor_id: userId,
      action: "order.created",
      module: "orders",
      status: "success",
      target_type: "order",
      target_id: order.id,
      new_value: {
        order_number: order.order_number,
        client_id: data.client_id,
        employee_id,
        total_amount: total,
        created_by_role: isAdmin ? "admin" : "employee",
      },
    });

    return order;
  });

export const respondToOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; action: "accept" | "decline" | "request_changes"; change_request?: unknown }) =>
    z.object({
      id: z.string().uuid(),
      action: z.enum(["accept", "decline", "request_changes"]),
      change_request: z.unknown().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await requirePermission(context, "orders.edit", "respond to orders");
    const status = data.action === "accept" ? "confirmed" as const : data.action === "decline" ? "declined" as const : "change_requested" as const;
    const patch = data.action === "request_changes"
      ? { status, change_request: (data.change_request ?? null) as any }
      : { status };
    const { error } = await context.supabase.from("orders").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true, status };
  });

export const updateOrderStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; status: string }) =>
    z.object({ id: z.string().uuid(), status: z.enum(["pending","confirmed","declined","change_requested","paid"]) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    const { error } = await context.supabase.from("orders").update({ status: data.status }).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Admin: orders held for credit approval, plus the decisions already taken. */
export const listCreditApprovals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    const { data, error } = await context.supabase
      .from("orders")
      .select("id, order_number, total_amount, status, created_at, credit_approval_status, credit_approval_reason, credit_reviewed_at, credit_check, clients(business_name), employee:employee_id(name), reviewer:credit_reviewed_by(name)")
      .not("credit_approval_status", "is", null)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []).map((o: any) => ({
      id: o.id as string,
      order_number: o.order_number as string,
      total_amount: Number(o.total_amount),
      created_at: o.created_at as string,
      decision: o.credit_approval_status as "pending" | "approved" | "rejected",
      reason: (o.credit_approval_reason ?? null) as string | null,
      reviewed_at: (o.credit_reviewed_at ?? null) as string | null,
      client_name: (o.clients?.business_name ?? null) as string | null,
      employee_name: (o.employee?.name ?? null) as string | null,
      reviewer_name: (o.reviewer?.name ?? null) as string | null,
      credit_limit: Number(o.credit_check?.credit_limit ?? 0),
      used: Number(o.credit_check?.used ?? 0),
      reserved: Number(o.credit_check?.reserved ?? 0),
      available: Number(o.credit_check?.available ?? 0),
      shortfall: Number(o.credit_check?.shortfall ?? 0),
    }));
  });

/** Admin decision on a held order. The database routine locks the order so only the first decision applies. */
export const reviewCreditApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      id: z.string().uuid(),
      action: z.enum(["approve", "reject"]),
      reason: z.string().trim().max(500).optional(),
    }).refine((v) => v.action === "approve" || Boolean(v.reason), { message: "A reason is required to reject" }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("review_order_credit_approval", {
      p_order_id: data.id, p_action: data.action, p_reason: data.reason ?? "",
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
