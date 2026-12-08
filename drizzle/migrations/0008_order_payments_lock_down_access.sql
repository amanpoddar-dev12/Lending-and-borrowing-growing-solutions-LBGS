REVOKE ALL ON public.order_adjustments, public.order_delivery_payments, public.order_payment_audit_log,
  public.order_payment_state, public.order_payment_view_only_admins FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (id, order_id, type, amount, customer_reason, customer_reason_category, created_at, reverses_adjustment_id)
  ON public.order_adjustments TO authenticated;
GRANT SELECT (id, order_id, amount, method, collected_at, reverses_payment_id)
  ON public.order_delivery_payments TO authenticated;
GRANT SELECT ON public.order_payment_audit_log, public.order_payment_state, public.order_payment_view_only_admins TO authenticated;
GRANT SELECT ON public.order_adjustments, public.order_delivery_payments, public.order_payment_audit_log,
  public.order_payment_state, public.order_payment_view_only_admins TO service_role;

REVOKE EXECUTE ON FUNCTION public.order_payment_records_immutable() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.can_manage_order_payments(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.order_payment_action(text,uuid,uuid,numeric,text,text,text,timestamptz,integer,uuid,text,text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_order_payment_view_only(uuid,boolean,text,text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_order_payment_list() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_order_payment_detail(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_order_payment_access() FROM PUBLIC, anon;