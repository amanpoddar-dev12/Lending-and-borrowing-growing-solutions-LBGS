-- ============ view-only admins ============
CREATE TABLE public.order_payment_view_only_admins (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  set_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.order_payment_view_only_admins TO authenticated;
GRANT ALL ON public.order_payment_view_only_admins TO service_role;
ALTER TABLE public.order_payment_view_only_admins ENABLE ROW LEVEL SECURITY;
CREATE POLICY "opvo_admin_read" ON public.order_payment_view_only_admins FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));

CREATE FUNCTION public.can_manage_order_payments(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(_user_id, 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.order_payment_view_only_admins v WHERE v.user_id = _user_id);
$$;
REVOKE EXECUTE ON FUNCTION public.can_manage_order_payments(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_order_payments(uuid) TO authenticated, service_role;

-- ============ running totals (derived; orders.total_amount is the original amount and is never touched) ============
CREATE TABLE public.order_payment_state (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  total_relief numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_relief >= 0),
  total_paid numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  version integer NOT NULL DEFAULT 0,
  paid_at timestamptz,
  status_before_paid text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.order_payment_state TO authenticated;
GRANT ALL ON public.order_payment_state TO service_role;
ALTER TABLE public.order_payment_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ops_admin_read" ON public.order_payment_state FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));
CREATE POLICY "ops_client_read" ON public.order_payment_state FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o JOIN public.clients c ON c.id = o.client_id
                  WHERE o.id = order_payment_state.order_id AND c.user_id = (SELECT auth.uid())));

-- ============ reliefs (append-only) ============
CREATE TABLE public.order_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('relief','reversal')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  customer_reason text,
  customer_reason_category text,
  internal_note text,
  reversal_reason text,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  reverses_adjustment_id uuid REFERENCES public.order_adjustments(id),
  idempotency_key uuid NOT NULL UNIQUE,
  CONSTRAINT order_adjustments_shape CHECK (
    (type = 'relief' AND reverses_adjustment_id IS NULL
       AND customer_reason_category IN ('damaged_item','short_quantity','price_correction','goodwill_discount','other')
       AND NULLIF(btrim(customer_reason), '') IS NOT NULL)
    OR
    (type = 'reversal' AND reverses_adjustment_id IS NOT NULL AND NULLIF(btrim(reversal_reason), '') IS NOT NULL)
  )
);
CREATE INDEX order_adjustments_order_idx ON public.order_adjustments (order_id, created_at);
CREATE INDEX order_adjustments_created_idx ON public.order_adjustments (created_at);
CREATE UNIQUE INDEX order_adjustments_one_reversal ON public.order_adjustments (reverses_adjustment_id)
  WHERE reverses_adjustment_id IS NOT NULL;
-- Column-level read access: internal_note, reversal_reason and created_by are never readable through the API.
GRANT SELECT (id, order_id, type, amount, customer_reason, customer_reason_category, created_at, reverses_adjustment_id)
  ON public.order_adjustments TO authenticated;
GRANT SELECT ON public.order_adjustments TO service_role;
ALTER TABLE public.order_adjustments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "oadj_admin_read" ON public.order_adjustments FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));
CREATE POLICY "oadj_client_read" ON public.order_adjustments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o JOIN public.clients c ON c.id = o.client_id
                  WHERE o.id = order_adjustments.order_id AND c.user_id = (SELECT auth.uid())));

-- ============ payments collected at delivery (append-only) ============
CREATE TABLE public.order_delivery_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL DEFAULT 'cash_on_delivery' CHECK (method = 'cash_on_delivery'),
  collected_by uuid NOT NULL REFERENCES public.profiles(id),
  collected_at timestamptz NOT NULL DEFAULT now(),
  note text,
  reversal_reason text,
  reverses_payment_id uuid REFERENCES public.order_delivery_payments(id),
  idempotency_key uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_delivery_payments_shape CHECK (
    reverses_payment_id IS NULL OR NULLIF(btrim(reversal_reason), '') IS NOT NULL
  )
);
CREATE INDEX order_delivery_payments_order_idx ON public.order_delivery_payments (order_id, collected_at);
CREATE INDEX order_delivery_payments_collected_idx ON public.order_delivery_payments (collected_at);
CREATE UNIQUE INDEX order_delivery_payments_one_reversal ON public.order_delivery_payments (reverses_payment_id)
  WHERE reverses_payment_id IS NOT NULL;
GRANT SELECT (id, order_id, amount, method, collected_at, reverses_payment_id)
  ON public.order_delivery_payments TO authenticated;
GRANT SELECT ON public.order_delivery_payments TO service_role;
ALTER TABLE public.order_delivery_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "odp_admin_read" ON public.order_delivery_payments FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));
CREATE POLICY "odp_client_read" ON public.order_delivery_payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o JOIN public.clients c ON c.id = o.client_id
                  WHERE o.id = order_delivery_payments.order_id AND c.user_id = (SELECT auth.uid())));

-- ============ audit trail (append-only) ============
CREATE TABLE public.order_payment_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id uuid,
  order_id uuid,
  action text NOT NULL,
  outcome text NOT NULL DEFAULT 'success' CHECK (outcome IN ('success','rejected')),
  actor_id uuid,
  actor_role text,
  before_value jsonb,
  after_value jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ip_address text,
  user_agent text
);
CREATE INDEX order_payment_audit_order_idx ON public.order_payment_audit_log (order_id, created_at);
CREATE INDEX order_payment_audit_created_idx ON public.order_payment_audit_log (created_at);
GRANT SELECT ON public.order_payment_audit_log TO authenticated;
GRANT SELECT ON public.order_payment_audit_log TO service_role;
ALTER TABLE public.order_payment_audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "opal_admin_read" ON public.order_payment_audit_log FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));

-- Nobody can change or remove these records, whatever their role.
CREATE FUNCTION public.order_payment_records_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: entries cannot be changed or removed', TG_TABLE_NAME;
END $$;
CREATE TRIGGER trg_order_adjustments_immutable BEFORE UPDATE OR DELETE ON public.order_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.order_payment_records_immutable();
CREATE TRIGGER trg_order_adjustments_no_truncate BEFORE TRUNCATE ON public.order_adjustments
  FOR EACH STATEMENT EXECUTE FUNCTION public.order_payment_records_immutable();
CREATE TRIGGER trg_order_delivery_payments_immutable BEFORE UPDATE OR DELETE ON public.order_delivery_payments
  FOR EACH ROW EXECUTE FUNCTION public.order_payment_records_immutable();
CREATE TRIGGER trg_order_delivery_payments_no_truncate BEFORE TRUNCATE ON public.order_delivery_payments
  FOR EACH STATEMENT EXECUTE FUNCTION public.order_payment_records_immutable();
CREATE TRIGGER trg_order_payment_audit_immutable BEFORE UPDATE OR DELETE ON public.order_payment_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.order_payment_records_immutable();
CREATE TRIGGER trg_order_payment_audit_no_truncate BEFORE TRUNCATE ON public.order_payment_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.order_payment_records_immutable();

-- ============ the single write path: relief, payment and their reversals ============
CREATE FUNCTION public.order_payment_action(
  _action text,
  _order_id uuid,
  _target_id uuid,
  _amount numeric,
  _category text,
  _reason text,
  _note text,
  _collected_at timestamptz,
  _expected_version integer,
  _idempotency_key uuid,
  _ip text DEFAULT NULL,
  _user_agent text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_order_id uuid := _order_id;
  v_o public.orders;
  v_st public.order_payment_state;
  v_adj public.order_adjustments;
  v_pay public.order_delivery_payments;
  v_online numeric;
  v_balance numeric;
  v_new_balance numeric;
  v_relief numeric;
  v_paid numeric;
  v_before jsonb;
  v_after jsonb;
  v_amount numeric := round(_amount, 2);
  v_reason text := NULLIF(btrim(_reason), '');
  v_note text := NULLIF(btrim(_note), '');
  v_entity text;
  v_code text;
  v_err text;
  v_id uuid;
  v_dup uuid;
  v_label text;
  v_when timestamptz := COALESCE(_collected_at, now());
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Not permitted';
  END IF;
  IF _action NOT IN ('relief','payment','reverse_relief','reverse_payment') THEN
    RAISE EXCEPTION 'Invalid action';
  END IF;
  IF _idempotency_key IS NULL THEN RAISE EXCEPTION 'A save key is required'; END IF;

  v_role := CASE WHEN public.can_manage_order_payments(v_uid) THEN 'admin' ELSE 'admin_view_only' END;
  v_entity := CASE WHEN _action IN ('relief','reverse_relief') THEN 'adjustment' ELSE 'payment' END;

  IF _action = 'reverse_relief' THEN
    SELECT * INTO v_adj FROM public.order_adjustments WHERE id = _target_id;
    IF v_adj.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
    v_order_id := v_adj.order_id;
  ELSIF _action = 'reverse_payment' THEN
    SELECT * INTO v_pay FROM public.order_delivery_payments WHERE id = _target_id;
    IF v_pay.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
    v_order_id := v_pay.order_id;
  END IF;

  -- One writer per order at a time.
  SELECT * INTO v_o FROM public.orders WHERE id = v_order_id FOR UPDATE;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;

  INSERT INTO public.order_payment_state(order_id) VALUES (v_order_id) ON CONFLICT (order_id) DO NOTHING;
  SELECT * INTO v_st FROM public.order_payment_state WHERE order_id = v_order_id FOR UPDATE;

  -- A retried save (same key) never creates a second entry.
  IF v_entity = 'adjustment' THEN
    SELECT id INTO v_dup FROM public.order_adjustments WHERE idempotency_key = _idempotency_key;
  ELSE
    SELECT id INTO v_dup FROM public.order_delivery_payments WHERE idempotency_key = _idempotency_key;
  END IF;
  IF v_dup IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', v_dup, 'version', v_st.version);
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_online
    FROM public.order_payments WHERE order_id = v_order_id AND status = 'verified';
  v_balance := GREATEST(v_o.total_amount - v_st.total_relief - v_st.total_paid - v_online, 0);
  v_before := jsonb_build_object(
    'original_amount', v_o.total_amount, 'total_relief', v_st.total_relief,
    'total_paid', v_st.total_paid + v_online, 'balance_due', v_balance, 'version', v_st.version);

  -- ---------- checks (a failed check is logged, not raised, so the log entry survives) ----------
  IF v_role <> 'admin' THEN
    v_code := 'forbidden'; v_err := 'You have view-only access to Order Payments.';
  ELSIF v_o.status IN ('pending','pending_client','change_requested','declined','client_rejected') THEN
    v_code := 'not_eligible'; v_err := 'This order has not been approved yet.';
  ELSIF _expected_version IS DISTINCT FROM v_st.version THEN
    v_code := 'stale'; v_err := 'This order was just changed by someone else. Reload to see the latest balance, then try again.';
  ELSIF _action IN ('relief','payment') THEN
    IF v_amount IS NULL OR v_amount <= 0 THEN
      v_code := 'invalid_amount'; v_err := 'Amount must be greater than 0.';
    ELSIF v_balance <= 0 THEN
      v_code := 'locked'; v_err := 'This order is fully paid.';
    ELSIF v_amount > v_balance THEN
      v_code := 'over_balance'; v_err := 'Amount is more than the balance due (' || v_balance::text || ').';
    ELSIF _action = 'relief' THEN
      v_label := CASE _category
        WHEN 'damaged_item' THEN 'Damaged item' WHEN 'short_quantity' THEN 'Short quantity'
        WHEN 'price_correction' THEN 'Price correction' WHEN 'goodwill_discount' THEN 'Goodwill discount'
        WHEN 'other' THEN v_reason END;
      IF _category IS NULL OR _category NOT IN ('damaged_item','short_quantity','price_correction','goodwill_discount','other') THEN
        v_code := 'reason_required'; v_err := 'Choose a reason for the customer.';
      ELSIF v_label IS NULL THEN
        v_code := 'reason_required'; v_err := 'Type the reason when you choose "Other".';
      END IF;
    ELSIF v_when > now() + interval '5 minutes' THEN
      v_code := 'invalid_date'; v_err := 'Payment time cannot be in the future.';
    END IF;
  ELSE
    IF v_reason IS NULL THEN
      v_code := 'reason_required'; v_err := 'A reason is required to reverse an entry.';
    ELSIF _action = 'reverse_relief' AND (v_adj.type <> 'relief'
          OR EXISTS (SELECT 1 FROM public.order_adjustments WHERE reverses_adjustment_id = v_adj.id)) THEN
      v_code := 'already_reversed'; v_err := 'This entry has already been reversed.';
    ELSIF _action = 'reverse_payment' AND (v_pay.reverses_payment_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM public.order_delivery_payments WHERE reverses_payment_id = v_pay.id)) THEN
      v_code := 'already_reversed'; v_err := 'This entry has already been reversed.';
    END IF;
  END IF;

  IF v_code IS NOT NULL THEN
    INSERT INTO public.order_payment_audit_log(entity_type, entity_id, order_id, action, outcome, actor_id, actor_role,
      before_value, after_value, reason, ip_address, user_agent)
    VALUES (v_entity, _target_id, v_order_id, _action || '_rejected', 'rejected', v_uid, v_role, v_before,
      jsonb_build_object('error', v_code, 'attempted_amount', v_amount, 'given_reason', COALESCE(v_reason, _category)),
      v_err, _ip, _user_agent);
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'message', v_err, 'version', v_st.version);
  END IF;

  -- ---------- apply ----------
  IF _action = 'relief' THEN
    INSERT INTO public.order_adjustments(order_id, type, amount, customer_reason, customer_reason_category,
      internal_note, created_by, idempotency_key)
    VALUES (v_order_id, 'relief', v_amount, v_label, _category, v_note, v_uid, _idempotency_key)
    RETURNING id INTO v_id;
  ELSIF _action = 'payment' THEN
    INSERT INTO public.order_delivery_payments(order_id, amount, collected_by, collected_at, note, idempotency_key)
    VALUES (v_order_id, v_amount, v_uid, v_when, v_note, _idempotency_key)
    RETURNING id INTO v_id;
  ELSIF _action = 'reverse_relief' THEN
    v_amount := v_adj.amount;
    INSERT INTO public.order_adjustments(order_id, type, amount, reversal_reason, created_by,
      reverses_adjustment_id, idempotency_key)
    VALUES (v_order_id, 'reversal', v_amount, v_reason, v_uid, v_adj.id, _idempotency_key)
    RETURNING id INTO v_id;
  ELSE
    v_amount := v_pay.amount;
    INSERT INTO public.order_delivery_payments(order_id, amount, collected_by, collected_at, reversal_reason,
      reverses_payment_id, idempotency_key)
    VALUES (v_order_id, v_amount, v_uid, now(), v_reason, v_pay.id, _idempotency_key)
    RETURNING id INTO v_id;
  END IF;

  -- Totals are always recomputed from the entries themselves.
  SELECT COALESCE(SUM(CASE WHEN type = 'relief' THEN amount ELSE -amount END), 0) INTO v_relief
    FROM public.order_adjustments WHERE order_id = v_order_id;
  SELECT COALESCE(SUM(CASE WHEN reverses_payment_id IS NULL THEN amount ELSE -amount END), 0) INTO v_paid
    FROM public.order_delivery_payments WHERE order_id = v_order_id;
  v_new_balance := v_o.total_amount - v_relief - v_paid - v_online;
  IF v_new_balance < 0 AND _action IN ('relief','payment') THEN
    RAISE EXCEPTION 'Balance cannot go below zero';
  END IF;
  v_new_balance := GREATEST(v_new_balance, 0);

  UPDATE public.order_payment_state
     SET total_relief = v_relief, total_paid = v_paid, version = version + 1, updated_at = now()
   WHERE order_id = v_order_id;

  v_after := jsonb_build_object(
    'original_amount', v_o.total_amount, 'total_relief', v_relief,
    'total_paid', v_paid + v_online, 'balance_due', v_new_balance, 'version', v_st.version + 1,
    'amount', v_amount);

  INSERT INTO public.order_payment_audit_log(entity_type, entity_id, order_id, action, actor_id, actor_role,
    before_value, after_value, reason, ip_address, user_agent)
  VALUES (v_entity, v_id, v_order_id,
    CASE _action WHEN 'relief' THEN 'relief_applied' WHEN 'payment' THEN 'payment_recorded'
                 WHEN 'reverse_relief' THEN 'relief_reversed' ELSE 'payment_reversed' END,
    v_uid, v_role, v_before, v_after,
    CASE _action WHEN 'relief' THEN v_label WHEN 'payment' THEN v_note ELSE v_reason END,
    _ip, _user_agent);

  -- ---------- Paid / reopened ----------
  IF v_new_balance = 0 AND v_st.paid_at IS NULL THEN
    UPDATE public.order_payment_state
       SET paid_at = now(),
           status_before_paid = CASE WHEN v_o.status IN ('completed','payment_pending') THEN v_o.status::text END
     WHERE order_id = v_order_id;
    IF v_o.status IN ('completed','payment_pending') THEN
      PERFORM set_config('app.order_workflow', 'on', true);
      UPDATE public.orders SET status = 'paid', updated_at = now() WHERE id = v_order_id;
      PERFORM set_config('app.order_workflow', '', true);
      INSERT INTO public.order_events(order_id, actor_id, event, from_status, to_status, note)
      VALUES (v_order_id, v_uid, 'payment_completed', v_o.status::text, 'paid', 'Balance fully settled');
    END IF;
    INSERT INTO public.order_payment_audit_log(entity_type, entity_id, order_id, action, actor_id, actor_role,
      before_value, after_value, reason, ip_address, user_agent)
    VALUES ('order', v_order_id, v_order_id, 'order_marked_paid', v_uid, v_role,
      jsonb_build_object('balance_due', v_balance, 'order_status', v_o.status::text),
      jsonb_build_object('balance_due', 0), 'Balance reached zero', _ip, _user_agent);
  ELSIF v_new_balance > 0 AND v_st.paid_at IS NOT NULL THEN
    UPDATE public.order_payment_state SET paid_at = NULL, status_before_paid = NULL WHERE order_id = v_order_id;
    IF v_st.status_before_paid IS NOT NULL AND v_o.status = 'paid' THEN
      PERFORM set_config('app.order_workflow', 'on', true);
      UPDATE public.orders SET status = v_st.status_before_paid::public.order_status, updated_at = now()
       WHERE id = v_order_id;
      PERFORM set_config('app.order_workflow', '', true);
      INSERT INTO public.order_events(order_id, actor_id, event, from_status, to_status, note)
      VALUES (v_order_id, v_uid, 'payment_reopened', 'paid', v_st.status_before_paid, 'A payment or discount was reversed');
    END IF;
    INSERT INTO public.order_payment_audit_log(entity_type, entity_id, order_id, action, actor_id, actor_role,
      before_value, after_value, reason, ip_address, user_agent)
    VALUES ('order', v_order_id, v_order_id, 'order_reopened', v_uid, v_role,
      jsonb_build_object('balance_due', 0), jsonb_build_object('balance_due', v_new_balance),
      'A reversal left a balance to pay', _ip, _user_agent);
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'version', v_st.version + 1,
    'balance_due', v_new_balance, 'paid', v_new_balance = 0);
END $$;
REVOKE EXECUTE ON FUNCTION public.order_payment_action(text,uuid,uuid,numeric,text,text,text,timestamptz,integer,uuid,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.order_payment_action(text,uuid,uuid,numeric,text,text,text,timestamptz,integer,uuid,text,text) TO authenticated, service_role;

-- ============ view-only switch ============
CREATE FUNCTION public.set_order_payment_view_only(_user_id uuid, _view_only boolean, _ip text DEFAULT NULL, _user_agent text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_was boolean; v_err text;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN RAISE EXCEPTION 'Not permitted'; END IF;
  v_was := EXISTS (SELECT 1 FROM public.order_payment_view_only_admins WHERE user_id = _user_id);
  IF NOT public.can_manage_order_payments(v_uid) THEN
    v_err := 'You have view-only access to Order Payments.';
  ELSIF _user_id = v_uid THEN
    v_err := 'You cannot change your own access.';
  ELSIF NOT public.has_role(_user_id, 'admin') THEN
    v_err := 'That person is not an admin.';
  END IF;
  IF v_err IS NOT NULL THEN
    INSERT INTO public.order_payment_audit_log(entity_type, entity_id, action, outcome, actor_id, actor_role,
      before_value, after_value, reason, ip_address, user_agent)
    VALUES ('admin_access', _user_id, 'access_change_rejected', 'rejected', v_uid,
      CASE WHEN public.can_manage_order_payments(v_uid) THEN 'admin' ELSE 'admin_view_only' END,
      jsonb_build_object('view_only', v_was), jsonb_build_object('view_only', _view_only), v_err, _ip, _user_agent);
    RETURN jsonb_build_object('ok', false, 'message', v_err);
  END IF;
  IF _view_only THEN
    INSERT INTO public.order_payment_view_only_admins(user_id, set_by) VALUES (_user_id, v_uid)
    ON CONFLICT (user_id) DO NOTHING;
  ELSE
    DELETE FROM public.order_payment_view_only_admins WHERE user_id = _user_id;
  END IF;
  INSERT INTO public.order_payment_audit_log(entity_type, entity_id, action, actor_id, actor_role,
    before_value, after_value, reason, ip_address, user_agent)
  VALUES ('admin_access', _user_id, 'access_changed', v_uid, 'admin',
    jsonb_build_object('view_only', v_was), jsonb_build_object('view_only', _view_only),
    CASE WHEN _view_only THEN 'Set to view-only' ELSE 'Set to full access' END, _ip, _user_agent);
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE EXECUTE ON FUNCTION public.set_order_payment_view_only(uuid,boolean,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_order_payment_view_only(uuid,boolean,text,text) TO authenticated, service_role;

-- ============ admin reads ============
CREATE FUNCTION public.admin_order_payment_list()
RETURNS TABLE (order_id uuid, order_number text, client_name text, order_date timestamptz, order_status text,
  original_amount numeric, total_relief numeric, total_paid numeric, balance_due numeric, version integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Not permitted'; END IF;
  RETURN QUERY
  SELECT o.id, o.order_number, c.business_name, o.order_date, o.status::text,
         o.total_amount, COALESCE(s.total_relief, 0),
         COALESCE(s.total_paid, 0) + COALESCE(op.online, 0),
         GREATEST(o.total_amount - COALESCE(s.total_relief, 0) - COALESCE(s.total_paid, 0) - COALESCE(op.online, 0), 0),
         COALESCE(s.version, 0)
    FROM public.orders o
    JOIN public.clients c ON c.id = o.client_id
    LEFT JOIN public.order_payment_state s ON s.order_id = o.id
    LEFT JOIN LATERAL (SELECT SUM(p.amount) AS online FROM public.order_payments p
                        WHERE p.order_id = o.id AND p.status = 'verified') op ON true
   WHERE o.status NOT IN ('pending','pending_client','change_requested','declined','client_rejected')
   ORDER BY o.order_date DESC
   LIMIT 2000;
END $$;
REVOKE EXECUTE ON FUNCTION public.admin_order_payment_list() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_order_payment_list() TO authenticated, service_role;

CREATE FUNCTION public.admin_order_payment_detail(_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_o public.orders; v_st public.order_payment_state; v_online numeric; v_client text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Not permitted'; END IF;
  SELECT * INTO v_o FROM public.orders WHERE id = _order_id;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  SELECT * INTO v_st FROM public.order_payment_state WHERE order_id = _order_id;
  SELECT business_name INTO v_client FROM public.clients WHERE id = v_o.client_id;
  SELECT COALESCE(SUM(amount), 0) INTO v_online FROM public.order_payments WHERE order_id = _order_id AND status = 'verified';
  RETURN jsonb_build_object(
    'can_manage', public.can_manage_order_payments(auth.uid()),
    'order', jsonb_build_object(
      'id', v_o.id, 'order_number', v_o.order_number, 'client_name', v_client, 'order_date', v_o.order_date,
      'order_status', v_o.status::text, 'original_amount', v_o.total_amount,
      'total_relief', COALESCE(v_st.total_relief, 0),
      'paid_at_delivery', COALESCE(v_st.total_paid, 0), 'paid_online', v_online,
      'total_paid', COALESCE(v_st.total_paid, 0) + v_online,
      'balance_due', GREATEST(v_o.total_amount - COALESCE(v_st.total_relief, 0) - COALESCE(v_st.total_paid, 0) - v_online, 0),
      'version', COALESCE(v_st.version, 0), 'paid_at', v_st.paid_at,
      'eligible', v_o.status NOT IN ('pending','pending_client','change_requested','declined','client_rejected')),
    'adjustments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'type', a.type, 'amount', a.amount, 'customer_reason', a.customer_reason,
        'customer_reason_category', a.customer_reason_category, 'internal_note', a.internal_note,
        'reversal_reason', a.reversal_reason, 'created_at', a.created_at,
        'reverses_adjustment_id', a.reverses_adjustment_id, 'created_by_name', COALESCE(p.name, p.email, 'Unknown'))
        ORDER BY a.created_at)
      FROM public.order_adjustments a LEFT JOIN public.profiles p ON p.id = a.created_by
      WHERE a.order_id = _order_id), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'amount', d.amount, 'method', d.method, 'collected_at', d.collected_at, 'note', d.note,
        'reversal_reason', d.reversal_reason, 'reverses_payment_id', d.reverses_payment_id,
        'collected_by_name', COALESCE(p.name, p.email, 'Unknown'))
        ORDER BY d.created_at)
      FROM public.order_delivery_payments d LEFT JOIN public.profiles p ON p.id = d.collected_by
      WHERE d.order_id = _order_id), '[]'::jsonb),
    'audit', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'entity_type', l.entity_type, 'entity_id', l.entity_id, 'action', l.action, 'outcome', l.outcome,
        'actor_id', l.actor_id, 'actor_name', COALESCE(p.name, p.email, 'Unknown'), 'actor_role', l.actor_role,
        'before_value', l.before_value, 'after_value', l.after_value, 'reason', l.reason,
        'created_at', l.created_at, 'ip_address', l.ip_address, 'user_agent', l.user_agent)
        ORDER BY l.created_at, l.id)
      FROM public.order_payment_audit_log l LEFT JOIN public.profiles p ON p.id = l.actor_id
      WHERE l.order_id = _order_id), '[]'::jsonb));
END $$;
REVOKE EXECUTE ON FUNCTION public.admin_order_payment_detail(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_order_payment_detail(uuid) TO authenticated, service_role;

CREATE FUNCTION public.admin_order_payment_access()
RETURNS TABLE (user_id uuid, name text, view_only boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Not permitted'; END IF;
  RETURN QUERY
  SELECT ur.user_id, COALESCE(p.name, p.email, 'Admin'),
         EXISTS (SELECT 1 FROM public.order_payment_view_only_admins v WHERE v.user_id = ur.user_id)
    FROM public.user_roles ur LEFT JOIN public.profiles p ON p.id = ur.user_id
   WHERE ur.role = 'admin'
   ORDER BY 2;
END $$;
REVOKE EXECUTE ON FUNCTION public.admin_order_payment_access() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_order_payment_access() TO authenticated, service_role;