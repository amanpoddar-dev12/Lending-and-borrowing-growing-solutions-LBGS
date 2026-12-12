-- Undelivered orders must not sit in used credit: release the ones that were
-- marked as counted when delivery-based counting was introduced.
SELECT set_config('app.order_workflow', 'on', true);
UPDATE public.orders o
   SET credit_utilized_at = NULL
 WHERE o.credit_utilized_at IS NOT NULL
   AND o.status::text NOT IN ('invoiced', 'paid', 'completed', 'declined', 'client_rejected')
   AND NOT EXISTS (SELECT 1 FROM public.delivery_otps d WHERE d.order_id = o.id AND d.used_at IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.order_id = o.id);
SELECT set_config('app.order_workflow', '', true);

SELECT public.refresh_credit_purse(c.id, 'undelivered_orders_released', NULL, NULL) FROM public.clients c;

COMMENT ON COLUMN public.employee_profiles.commission_rate IS 'DEPRECATED: commission was removed from the app';
COMMENT ON COLUMN public.payslips.commission IS 'DEPRECATED: commission was removed from the app';