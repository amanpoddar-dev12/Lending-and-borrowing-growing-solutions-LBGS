<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep login code entry in a browser-only enhancement component using the shared InputOTP control; SMS autofill must never submit or alter authentication verification.
- Self-service profile edits use authenticated server functions scoped to the caller's profile ID and existing RLS; never use privileged clients for ordinary name changes.
- All flat-table Excel exports share the lazy-loaded exporter in src/lib/csv.ts so branding and worksheet formatting stay consistent across roles.
- Keep optional PAN normalization in a browser-safe validation module so the server can validate it without importing authentication into tests.
- Order approval decisions (client or admin) go through `client_review_order`, which row-locks the order so only the first decision applies; never update approval status directly.
- Client phone/GST normalization and duplicate blocking live in the `clients_normalize_dedupe` trigger; server checks only add friendlier messages and conflict flags.
- Client/employee "delete" is deactivation (active=false + sign-in ban) done only from Settings management tabs, so history stays intact.
- Offer rules (limits, status, which offers are live) live in the client-safe `src/lib/offers.ts`, shared by the form, server functions and tests; the database repeats them as CHECK constraints and RLS.
- Offer images sit in the private `offer-images` bucket (the workspace blocks public buckets); `offers.image_url` holds the object name and the browser signs viewing links in `src/lib/offer-images.ts`, because server-signed links don't resolve in draft previews.
- No demo or shared test sign-in exists in code: every session comes from the OTP verify flow, so never add a server function that mints a session without one.
- Order Payments writes go only through the `order_payment_action` database routine (locks the order, checks version and idempotency key, writes the audit row in the same transaction); tables have no direct write grants and are append-only by trigger.
- Order Payments tables use explicit REVOKE then column-level SELECT grants, because database default privileges are permissive; clients read only customer-safe columns, admins read full detail via `admin_order_payment_*` routines.
- New module tables are `order_adjustments`, `order_delivery_payments` and `order_payment_audit_log`, because `order_payments` and `audit_logs` already serve the proof-verification flow and the general audit page.
- Credit checks are per customer and live in the `orders_credit_check` trigger and `credit_purse_position`; used credit counts only orders with `credit_utilized_at` (set once at verified delivery), undelivered orders count as reserved, so app code never recomputes either.
- Credit decisions on held orders go only through `review_order_credit_approval` (row lock, first decision wins); never update `credit_*` columns or leave `pending_credit_approval` directly.
