import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  amountError, balanceDue, filterAudit, paymentStatus, reliefInputSchema, reliefReasonError,
  reversalInputSchema, type AuditEntry,
} from "./order-payments";

describe("order balance", () => {
  test("1000 with reliefs 100 and 50 and payments 300 and 400 leaves 150", () => {
    assert.equal(balanceDue(1000, 100 + 50, 300 + 400), 150);
  });
  test("balance never goes below 0", () => {
    assert.equal(balanceDue(1000, 600, 600), 0);
  });
  test("status is Unpaid, Partially Paid or Paid", () => {
    assert.equal(paymentStatus({ total_relief: 0, total_paid: 0, balance_due: 1000 }), "unpaid");
    assert.equal(paymentStatus({ total_relief: 150, total_paid: 700, balance_due: 150 }), "partially_paid");
    assert.equal(paymentStatus({ total_relief: 150, total_paid: 850, balance_due: 0 }), "paid");
  });
});

describe("relief and payment amounts", () => {
  test("zero and negative amounts are rejected", () => {
    assert.ok(amountError(0, 150));
    assert.ok(amountError(-5, 150));
  });
  test("an amount above the balance is rejected, the exact balance is allowed", () => {
    assert.ok(amountError(150.01, 150));
    assert.equal(amountError(150, 150), null);
  });
  test("a fully paid order is locked", () => {
    assert.ok(amountError(1, 0));
  });
});

describe("reasons", () => {
  test("a customer-facing reason is required, and Other needs text", () => {
    assert.ok(reliefReasonError("", ""));
    assert.ok(reliefReasonError("other", "  "));
    assert.equal(reliefReasonError("other", "Late delivery"), null);
    assert.equal(reliefReasonError("damaged_item", ""), null);
  });
  test("the server refuses Other without text and a reversal without a reason", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const relief = { orderId: id, expectedVersion: 0, idempotencyKey: id, amount: 10, category: "other" };
    assert.equal(reliefInputSchema.safeParse(relief).success, false);
    assert.equal(reliefInputSchema.safeParse({ ...relief, otherReason: "Late" }).success, true);
    const rev = { kind: "relief", entryId: id, expectedVersion: 1, idempotencyKey: id, reason: "  " };
    assert.equal(reversalInputSchema.safeParse(rev).success, false);
  });
});

describe("audit timeline filters", () => {
  const row = (action: string, actor_id: string, created_at: string) =>
    ({ action, actor_id, created_at }) as AuditEntry;
  const rows = [
    row("relief_applied", "a", "2026-12-01T10:00:00"),
    row("payment_recorded", "b", "2026-12-05T10:00:00"),
    row("payment_rejected", "a", "2026-12-09T10:00:00"),
  ];
  test("filters by event type, actor and date range", () => {
    assert.equal(filterAudit(rows, { action: "all", actor: "all", from: "", to: "" }).length, 3);
    assert.deepEqual(filterAudit(rows, { action: "all", actor: "a", from: "", to: "" }).map((r) => r.action), ["relief_applied", "payment_rejected"]);
    assert.deepEqual(filterAudit(rows, { action: "all", actor: "all", from: "2026-12-05", to: "2026-12-05" }).map((r) => r.action), ["payment_recorded"]);
    assert.equal(filterAudit(rows, { action: "payment_rejected", actor: "b", from: "", to: "" }).length, 0);
  });
});
