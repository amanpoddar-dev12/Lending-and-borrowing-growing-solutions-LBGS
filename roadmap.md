- [x] Add self-service name editing in Settings for admin, employee, and client.
- [x] Simplify Excel exports and add both logos as watermarks.
- [x] Verify saved names and a downloaded workbook (admin save/reload/restore and actual Customers export; all roles share self-scoped RLS).
- [x] Fix admin export paths that bypass logo branding and verify Audit log downloads (all and filtered).
- [x] Embed watermarks as visible worksheet images for spreadsheet-viewer compatibility; visually verified a rendered Customers export with both header logos together.
- [x] Make PAN optional in admin and employee client forms and creation validation; verified validation tests, signed-in admin blank-PAN Save availability, and database function/nullable column.- [ ] 1. +91 fixed prefix and 10-digit validation in admin client form
- [x] 2. Admin can approve/reject orders (notify admin+client, first decision wins, recorded)
- [x] 3. Client onboarding/KYC: link existing client by phone/GSTIN, no duplicate KYC, uniqueness
- [x] 4. Fix client-employee assignment visibility
- [x] 5. Assigned Employee column in client Excel export
- [x] 6. Settings: Client/Employee Management tabs with soft-delete (deactivate) + audit

- [x] Offers: admin management page (list, filters, form, image upload, duplicate/toggle/delete)
- [x] Offers: client dashboard carousel of live offers
- [x] Demo logins removed everywhere (owner request)

- [x] Order Payments: storage, rules and audit trail (API checks passed: balances, rejections, view-only admin, client-safe reads, append-only)
- [ ] Order Payments: admin page, detail panel, forms, access dialog, audit export — built, browser check not finished
- [ ] Order Payments: read-only customer breakdown on order detail — built, not checked in a browser
- [ ] Order Payments: analytics cards — built, not checked in a browser
- [ ] Order Payments: finish browser check (script at /tmp/browser/op/ui.py; first locator needs narrowing to the Summary region)

- [x] Commission removed from Employees page, export, employee/payslip inputs; stored fields marked retired
- [x] Credit approval: per-customer check, hold + admin notification (database)
- [x] Credit approval: admin approve/reject panel and history on Credit purse page, status label, employee message — built, not exercised signed-in
- [x] Credit Purse: undelivered orders released from used credit and shown as reserved
- [ ] Credit approval: run one real approve, one reject and one delivery as a signed-in admin/employee to confirm
