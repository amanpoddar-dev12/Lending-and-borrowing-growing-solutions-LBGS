CREATE OR REPLACE FUNCTION public.submit_order_for_client(p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_o public.orders; v_client_user uuid;
BEGIN
  SELECT * INTO v_o FROM public.orders WHERE id = p_id FOR UPDATE;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.has_role(auth.uid(), 'admin') OR v_o.employee_id = auth.uid()) THEN
    RAISE EXCEPTION 'Not permitted';
  END IF;
  IF NOT public.has_employee_permission(auth.uid(), 'orders.approve') THEN
    RAISE EXCEPTION 'You do not have permission to submit orders for approval';
  END IF;
  IF v_o.status NOT IN ('pending','confirmed','change_requested','client_rejected') THEN
    RAISE EXCEPTION 'Order cannot be submitted from its current state';
  END IF;

  UPDATE public.orders SET status = 'pending_client', updated_at = now() WHERE id = p_id;

  INSERT INTO public.order_events(order_id, actor_id, event, from_status, to_status)
  VALUES (p_id, auth.uid(), 'submitted_for_approval', v_o.status::text, 'pending_client');

  SELECT user_id INTO v_client_user FROM public.clients WHERE id = v_o.client_id;
  IF v_client_user IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, message, reference_id)
    VALUES (v_client_user, 'order_approval', 'Order awaiting your approval',
            'Order ' || v_o.order_number || ' needs your review', p_id::text);
  END IF;

  INSERT INTO public.notifications(user_id, type, title, message, reference_id)
  SELECT ur.user_id, 'order_approval', 'Order awaiting approval',
         'Order ' || v_o.order_number || ' can be accepted or rejected by you or the client', p_id::text
  FROM public.user_roles ur
  WHERE ur.role = 'admin' AND ur.user_id IS DISTINCT FROM v_client_user;

  INSERT INTO public.audit_logs(actor_id, action, module, status, target_type, target_id, old_value, new_value)
  VALUES (auth.uid(), 'order.submitted_for_client', 'orders', 'success', 'order', p_id::text,
          jsonb_build_object('status', v_o.status), jsonb_build_object('status','pending_client'));
END;$function$;

CREATE OR REPLACE FUNCTION public.client_review_order(p_id uuid, p_action text, p_checklist jsonb DEFAULT '{}'::jsonb, p_remarks text DEFAULT NULL::text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_o public.orders; v_status public.order_status; v_is_admin boolean; v_client_user uuid; v_by text;
BEGIN
  IF p_action NOT IN ('approve','reject') THEN RAISE EXCEPTION 'Invalid action'; END IF;
  -- Row lock: simultaneous admin/client decisions are serialised; the second sees the new status.
  SELECT * INTO v_o FROM public.orders WHERE id = p_id FOR UPDATE;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  v_is_admin := public.has_role(auth.uid(), 'admin');
  SELECT user_id INTO v_client_user FROM public.clients WHERE id = v_o.client_id;
  IF NOT v_is_admin AND v_client_user IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Not permitted';
  END IF;
  IF v_o.status <> 'pending_client' THEN
    RAISE EXCEPTION 'This order has already been decided (current status: %)', v_o.status;
  END IF;
  v_by := CASE WHEN v_client_user = auth.uid() THEN 'client' ELSE 'admin' END;

  v_status := CASE p_action WHEN 'approve' THEN 'client_approved'::public.order_status ELSE 'client_rejected'::public.order_status END;
  PERFORM set_config('app.order_workflow','on',true);
  UPDATE public.orders SET status = v_status, updated_at = now() WHERE id = p_id;
  PERFORM set_config('app.order_workflow','',true);

  INSERT INTO public.order_approvals(order_id, actor_id, action, checklist, remarks)
  VALUES (p_id, auth.uid(), p_action, COALESCE(p_checklist,'{}'::jsonb) || jsonb_build_object('decided_by', v_by), p_remarks);

  INSERT INTO public.order_events(order_id, actor_id, event, from_status, to_status, note)
  VALUES (p_id, auth.uid(), v_by || '_' || p_action, 'pending_client', v_status::text, p_remarks);

  -- Close every open approval reminder for this order.
  UPDATE public.notifications SET is_read = true, read_at = now()
  WHERE reference_id = p_id::text AND type = 'order_approval' AND is_read = false;

  IF v_o.employee_id IS NOT NULL AND v_o.employee_id <> auth.uid() THEN
    INSERT INTO public.notifications(user_id, type, title, message, reference_id)
    VALUES (v_o.employee_id, 'order_decision',
            CASE p_action WHEN 'approve' THEN 'Order accepted — start processing' ELSE 'Order rejected by ' || v_by END,
            'Order ' || v_o.order_number, p_id::text);
  END IF;
  IF v_by = 'admin' AND v_client_user IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, message, reference_id)
    VALUES (v_client_user, 'order_decision',
            CASE p_action WHEN 'approve' THEN 'Your order was accepted' ELSE 'Your order was rejected' END,
            'Order ' || v_o.order_number || COALESCE(' — ' || p_remarks, ''), p_id::text);
  ELSIF v_by = 'client' THEN
    INSERT INTO public.notifications(user_id, type, title, message, reference_id)
    SELECT ur.user_id, 'order_decision',
           CASE p_action WHEN 'approve' THEN 'Client accepted order' ELSE 'Client rejected order' END,
           'Order ' || v_o.order_number, p_id::text
    FROM public.user_roles ur WHERE ur.role = 'admin';
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, module, status, target_type, target_id, old_value, new_value, remarks)
  VALUES (auth.uid(), 'order.' || v_by || '_' || p_action, 'orders', 'success', 'order', p_id::text,
          jsonb_build_object('status','pending_client'),
          jsonb_build_object('status', v_status::text, 'decided_by', v_by, 'checklist', COALESCE(p_checklist,'{}'::jsonb)), p_remarks);
END;$function$;

CREATE OR REPLACE FUNCTION public.normalize_and_dedupe_client()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE v_digits text;
BEGIN
  IF NEW.phone IS NOT NULL THEN
    v_digits := regexp_replace(NEW.phone, '\D', '', 'g');
    IF length(v_digits) = 12 AND left(v_digits, 2) = '91' THEN v_digits := substr(v_digits, 3);
    ELSIF length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN v_digits := substr(v_digits, 2); END IF;
    IF length(v_digits) = 10 THEN NEW.phone := '+91' || v_digits; END IF;
    NEW.phone := NULLIF(trim(NEW.phone), '');
  END IF;
  IF NEW.gst_number IS NOT NULL THEN
    NEW.gst_number := NULLIF(upper(regexp_replace(NEW.gst_number, '\s', '', 'g')), '');
  END IF;
  -- Only new or changed values are checked, so existing duplicates stay readable/editable.
  IF NEW.phone IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.phone IS DISTINCT FROM OLD.phone)
     AND EXISTS (SELECT 1 FROM public.clients c WHERE c.phone = NEW.phone AND c.id <> NEW.id) THEN
    RAISE EXCEPTION 'A client with mobile number % already exists', NEW.phone USING ERRCODE = '23505';
  END IF;
  IF NEW.gst_number IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.gst_number IS DISTINCT FROM OLD.gst_number)
     AND EXISTS (SELECT 1 FROM public.clients c WHERE upper(c.gst_number) = NEW.gst_number AND c.id <> NEW.id) THEN
    RAISE EXCEPTION 'A client with GST number % already exists', NEW.gst_number USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;$function$;
REVOKE EXECUTE ON FUNCTION public.normalize_and_dedupe_client() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS clients_normalize_dedupe ON public.clients;
CREATE TRIGGER clients_normalize_dedupe BEFORE INSERT OR UPDATE OF phone, gst_number ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.normalize_and_dedupe_client();

CREATE INDEX IF NOT EXISTS clients_phone_idx ON public.clients (phone);
CREATE INDEX IF NOT EXISTS clients_gst_upper_idx ON public.clients (upper(gst_number));

ALTER PUBLICATION supabase_realtime ADD TABLE public.client_employees;