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
