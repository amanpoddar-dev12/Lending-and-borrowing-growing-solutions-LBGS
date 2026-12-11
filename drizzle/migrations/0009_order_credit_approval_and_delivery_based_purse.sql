ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'pending_credit_approval';

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS credit_utilized_at timestamptz,
  ADD COLUMN IF NOT EXISTS credit_approval_status text,
  ADD COLUMN IF NOT EXISTS credit_approval_reason text,
  ADD COLUMN IF NOT EXISTS credit_reviewed_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS credit_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS credit_check jsonb;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_credit_approval_status_check
  CHECK (credit_approval_status IS NULL OR credit_approval_status IN ('pending','approved','rejected'));

CREATE INDEX IF NOT EXISTS orders_credit_approval_idx
  ON public.orders (credit_approval_status, created_at DESC)
  WHERE credit_approval_status IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_credit_reviewed_by_idx
  ON public.orders (credit_reviewed_by) WHERE credit_reviewed_by IS NOT NULL;

ALTER TABLE public.credit_purse
  ADD COLUMN IF NOT EXISTS reserved_credit numeric NOT NULL DEFAULT 0;

-- Existing orders were already counted into used credit under the old rule.
-- Mark them as counted so no current balance changes.
SELECT set_config('app.order_workflow', 'on', true);
UPDATE public.orders SET credit_utilized_at = COALESCE(created_at, now()) WHERE credit_utilized_at IS NULL;
SELECT set_config('app.order_workflow', '', true);

-- Single source of truth for a client's credit position.
CREATE OR REPLACE FUNCTION public.credit_purse_position(
  _client_id uuid, _exclude_order uuid DEFAULT NULL,
  OUT credit_limit numeric, OUT used numeric, OUT reserved numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_ord numeric; v_paid numeric;
BEGIN
  SELECT c.credit_limit INTO credit_limit FROM public.clients c WHERE c.id = _client_id;

  -- Used: only orders whose delivery has been verified (counted once, via credit_utilized_at).
  SELECT COALESCE(SUM(o.total_amount), 0) INTO v_ord
    FROM public.orders o
   WHERE o.client_id = _client_id
     AND o.credit_utilized_at IS NOT NULL
     AND o.status::text NOT IN ('declined', 'client_rejected');

  SELECT COALESCE((SELECT SUM(op.amount)
                     FROM public.order_payments op
                     JOIN public.orders o ON o.id = op.order_id
                    WHERE op.client_id = _client_id AND op.status = 'verified'
                      AND o.credit_utilized_at IS NOT NULL), 0)
       + COALESCE((SELECT SUM(p.amount) FROM public.payments p WHERE p.client_id = _client_id), 0)
    INTO v_paid;

  used := GREATEST(v_ord - v_paid, 0);

  -- Reserved: active orders not delivered yet (net of verified advance payments).
  SELECT COALESCE(SUM(GREATEST(o.total_amount - COALESCE((
            SELECT SUM(op.amount) FROM public.order_payments op
             WHERE op.order_id = o.id AND op.status = 'verified'), 0), 0)), 0)
    INTO reserved
    FROM public.orders o
   WHERE o.client_id = _client_id
     AND o.credit_utilized_at IS NULL
     AND o.status::text NOT IN ('declined', 'client_rejected', 'pending_credit_approval')
     AND (_exclude_order IS NULL OR o.id <> _exclude_order);
END; $function$;

REVOKE EXECUTE ON FUNCTION public.credit_purse_position(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.refresh_credit_purse(_client_id uuid, _event text DEFAULT 'recalculated'::text, _source_table text DEFAULT NULL::text, _source_id text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_limit NUMERIC; v_used NUMERIC; v_reserved NUMERIC; v_prev NUMERIC;
BEGIN
  SELECT p.credit_limit, p.used, p.reserved INTO v_limit, v_used, v_reserved
    FROM public.credit_purse_position(_client_id) p;
  IF v_limit IS NULL THEN RETURN; END IF;

  SELECT used_credit INTO v_prev FROM public.credit_purse WHERE client_id = _client_id;

  INSERT INTO public.credit_purse (client_id, credit_limit, used_credit, remaining_credit, utilization_percent, reserved_credit, last_updated)
  VALUES (_client_id, v_limit, v_used, v_limit - v_used,
          CASE WHEN v_limit > 0 THEN LEAST(100, (v_used / v_limit) * 100) ELSE 0 END, v_reserved, now())
  ON CONFLICT (client_id) DO UPDATE SET
    credit_limit = EXCLUDED.credit_limit,
    used_credit = EXCLUDED.used_credit,
    remaining_credit = EXCLUDED.remaining_credit,
    utilization_percent = EXCLUDED.utilization_percent,
    reserved_credit = EXCLUDED.reserved_credit,
    last_updated = now();

  IF v_prev IS DISTINCT FROM v_used OR _event <> 'recalculated' THEN
    INSERT INTO public.credit_purse_events(client_id, event, source_table, source_id, actor_id,
      credit_limit, used_before, used_after, delta, remaining_after)
    VALUES (_client_id, _event, _source_table, _source_id, auth.uid(),
      v_limit, COALESCE(v_prev,0), v_used, v_used - COALESCE(v_prev,0), v_limit - v_used);
  END IF;
END; $function$;

-- Credit check on every new order.
CREATE OR REPLACE FUNCTION public.orders_credit_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_limit numeric; v_used numeric; v_reserved numeric; v_available numeric;
BEGIN
  -- These are system-managed; never trust values supplied with a new order.
  NEW.credit_utilized_at := NULL;
  NEW.credit_approval_status := NULL;
  NEW.credit_approval_reason := NULL;
  NEW.credit_reviewed_by := NULL;
  NEW.credit_reviewed_at := NULL;
  NEW.credit_check := NULL;

  IF NEW.status::text = 'pending_credit_approval' THEN
    NEW.status := 'pending';
  END IF;
  IF NEW.status::text IN ('declined', 'client_rejected') OR COALESCE(NEW.total_amount, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  -- Serialise orders for the same client so two orders cannot both pass on the same headroom.
  PERFORM 1 FROM public.clients c WHERE c.id = NEW.client_id FOR NO KEY UPDATE;

  SELECT p.credit_limit, p.used, p.reserved INTO v_limit, v_used, v_reserved
    FROM public.credit_purse_position(NEW.client_id, NEW.id) p;
  IF v_limit IS NULL THEN RETURN NEW; END IF;

  v_available := v_limit - v_used - v_reserved;
  IF NEW.total_amount > v_available THEN
    NEW.credit_check := jsonb_build_object(
      'credit_limit', v_limit, 'used', v_used, 'reserved', v_reserved,
      'available', v_available, 'order_total', NEW.total_amount,
      'shortfall', NEW.total_amount - v_available,
      'next_status', NEW.status::text);
    NEW.credit_approval_status := 'pending';
    NEW.status := 'pending_credit_approval';
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.orders_credit_check_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_client text;
BEGIN
  IF NEW.credit_approval_status IS DISTINCT FROM 'pending' THEN RETURN NEW; END IF;
  SELECT business_name INTO v_client FROM public.clients WHERE id = NEW.client_id;

  INSERT INTO public.order_events(order_id, actor_id, event, from_status, to_status, note)
  VALUES (NEW.id, auth.uid(), 'credit_approval_requested', NEW.credit_check->>'next_status', 'pending_credit_approval',
          'Order value ' || NEW.total_amount || ' exceeds available credit ' || (NEW.credit_check->>'available'));

  INSERT INTO public.notifications(user_id, type, title, message, reference_id)
  SELECT ur.user_id, 'credit_approval', 'Order needs credit approval',
         'Order ' || NEW.order_number || ' for ' || COALESCE(v_client, 'client') || ' exceeds available credit by ₹'
           || to_char((NEW.credit_check->>'shortfall')::numeric, 'FM999,999,999,990.00'),
         NEW.id::text
    FROM public.user_roles ur WHERE ur.role = 'admin';

  INSERT INTO public.audit_logs(actor_id, action, module, status, target_type, target_id, new_value)
  VALUES (auth.uid(), 'order.credit_approval_requested', 'orders', 'success', 'order', NEW.id::text, NEW.credit_check);
  RETURN NEW;
END; $function$;

DROP TRIGGER IF EXISTS trg_orders_credit_check ON public.orders;
CREATE TRIGGER trg_orders_credit_check BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_credit_check();
DROP TRIGGER IF EXISTS trg_orders_credit_check_notify ON public.orders;
CREATE TRIGGER trg_orders_credit_check_notify AFTER INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_credit_check_notify();

-- Count an order into used credit once, when delivery is verified.
CREATE OR REPLACE FUNCTION public.orders_mark_credit_utilized()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.credit_utilized_at IS NULL AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status::text = 'invoiced'
       OR (NEW.status::text = 'completed'
           AND EXISTS (SELECT 1 FROM public.delivery_otps d WHERE d.order_id = NEW.id AND d.used_at IS NOT NULL)) THEN
      NEW.credit_utilized_at := now();
    END IF;
  END IF;
  RETURN NEW;
END; $function$;

-- Named to run after trg_enforce_orders_update (BEFORE triggers fire alphabetically).
DROP TRIGGER IF EXISTS trg_orders_z_credit_utilized ON public.orders;
CREATE TRIGGER trg_orders_z_credit_utilized BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_mark_credit_utilized();

CREATE OR REPLACE FUNCTION public.enforce_orders_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  is_admin boolean := public.has_role(auth.uid(), 'admin');
  is_client_owner boolean := EXISTS (SELECT 1 FROM public.clients c WHERE c.id = NEW.client_id AND c.user_id = auth.uid());
  is_assigned_employee boolean := (OLD.employee_id = auth.uid());
BEGIN
  -- Trusted workflow routines set this flag; they do their own authorization.
  IF current_setting('app.order_workflow', true) = 'on' THEN
    RETURN NEW;
  END IF;

  -- Credit decisions go only through review_order_credit_approval, for everyone.
  IF NEW.credit_utilized_at IS DISTINCT FROM OLD.credit_utilized_at
     OR NEW.credit_approval_status IS DISTINCT FROM OLD.credit_approval_status
     OR NEW.credit_approval_reason IS DISTINCT FROM OLD.credit_approval_reason
     OR NEW.credit_reviewed_by IS DISTINCT FROM OLD.credit_reviewed_by
     OR NEW.credit_reviewed_at IS DISTINCT FROM OLD.credit_reviewed_at
     OR NEW.credit_check IS DISTINCT FROM OLD.credit_check THEN
    RAISE EXCEPTION 'Credit approval details are managed by the system';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND (OLD.status::text = 'pending_credit_approval' OR NEW.status::text = 'pending_credit_approval') THEN
    RAISE EXCEPTION 'This order is awaiting credit approval by an admin';
  END IF;
  IF OLD.status::text = 'pending_credit_approval' AND NEW.total_amount IS DISTINCT FROM OLD.total_amount THEN
    RAISE EXCEPTION 'This order is awaiting credit approval by an admin';
  END IF;

  IF is_admin THEN RETURN NEW; END IF;

  IF NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.client_id  IS DISTINCT FROM OLD.client_id
     OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.order_number IS DISTINCT FROM OLD.order_number THEN
    RAISE EXCEPTION 'Not allowed to modify protected order fields';
  END IF;

  IF is_client_owner AND NOT is_assigned_employee THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status = 'pending' AND NEW.status = 'declined')
       AND NOT (OLD.status = 'pending_client' AND NEW.status IN ('client_approved','client_rejected')) THEN
      RAISE EXCEPTION 'Clients may only respond to orders awaiting them';
    END IF;
    IF NEW.delivery_date IS DISTINCT FROM OLD.delivery_date OR NEW.notes IS DISTINCT FROM OLD.notes THEN
      RAISE EXCEPTION 'Clients may not edit order details';
    END IF;
    RETURN NEW;
  END IF;

  IF is_assigned_employee THEN
    IF OLD.status IN ('invoiced','paid','client_approved','payment_pending','payment_submitted','payment_verified','out_for_delivery','completed') THEN
      RAISE EXCEPTION 'Order is locked';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status NOT IN ('pending','confirmed','pending_client') THEN
      RAISE EXCEPTION 'Employees may not transition to this status';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Not allowed';
END;
$function$;

-- Admin decision on an order held for credit approval. First decision wins.
CREATE OR REPLACE FUNCTION public.review_order_credit_approval(p_order_id uuid, p_action text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_o public.orders; v_reason text := NULLIF(trim(COALESCE(p_reason, '')), ''); v_next text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can review credit approvals';
  END IF;
  IF p_action NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'Invalid action'; END IF;
  IF p_action = 'reject' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to reject';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF v_o.status::text <> 'pending_credit_approval' OR v_o.credit_approval_status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'This credit request has already been reviewed';
  END IF;

  v_next := CASE WHEN p_action = 'reject' THEN 'declined'
                 WHEN v_o.credit_check->>'next_status' = 'pending' THEN 'pending'
                 ELSE 'confirmed' END;

  PERFORM set_config('app.order_workflow', 'on', true);
  UPDATE public.orders
     SET status = v_next::public.order_status,
         credit_approval_status = CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
         credit_approval_reason = v_reason,
         credit_reviewed_by = auth.uid(),
         credit_reviewed_at = now(),
         updated_at = now()
   WHERE id = p_order_id;
  PERFORM set_config('app.order_workflow', '', true);

  INSERT INTO public.order_events(order_id, actor_id, event, from_status, to_status, note)
  VALUES (p_order_id, auth.uid(),
          CASE WHEN p_action = 'approve' THEN 'credit_approved' ELSE 'credit_rejected' END,
          'pending_credit_approval', v_next, v_reason);

  IF v_o.employee_id IS NOT NULL AND v_o.employee_id IS DISTINCT FROM auth.uid() THEN
    INSERT INTO public.notifications(user_id, type, title, message, reference_id)
    VALUES (v_o.employee_id, 'credit_approval',
            'Order ' || v_o.order_number || CASE WHEN p_action = 'approve' THEN ' credit approved' ELSE ' credit rejected' END,
            COALESCE(v_reason, 'Reviewed by admin'), p_order_id::text);
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, module, status, target_type, target_id, old_value, new_value, remarks)
  VALUES (auth.uid(), 'order.credit_' || CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
          'orders', 'success', 'order', p_order_id::text,
          jsonb_build_object('status', 'pending_credit_approval'),
          jsonb_build_object('status', v_next, 'credit_check', v_o.credit_check), v_reason);

  -- Approved orders continue on the normal path: straight to the client unless
  -- the order also tripped the employee's own order limit.
  IF p_action = 'approve' AND v_next = 'confirmed' THEN
    PERFORM public.submit_order_for_client(p_order_id);
  END IF;
END; $function$;

REVOKE EXECUTE ON FUNCTION public.review_order_credit_approval(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_order_credit_approval(uuid, text, text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.orders_credit_check() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.orders_credit_check_notify() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.orders_mark_credit_utilized() FROM PUBLIC, anon, authenticated;