import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { liveOffers, offerInputSchema, offerStatus } from "./offers";

const base = {
  title: "Monsoon sale",
  offer_type: "text" as const,
  description: "10% off",
  background_color: null,
  image_url: null,
  image_alt: null,
  cta_label: null,
  cta_url: null,
  start_date: null,
  end_date: null,
  is_active: true,
  display_order: 0,
};
const issues = (v: unknown) => {
  const r = offerInputSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => String(i.path[0]));
};

describe("offer status", () => {
  test("inside the date window and switched on is active", () => {
    assert.equal(offerStatus({ is_active: true, start_date: "2026-12-01", end_date: "2026-12-31" }, "2026-12-09"), "active");
    assert.equal(offerStatus({ is_active: true, start_date: "2026-12-09", end_date: "2026-12-09" }, "2026-12-09"), "active");
  });
  test("no dates runs indefinitely", () => {
    assert.equal(offerStatus({ is_active: true, start_date: null, end_date: null }, "2026-12-09"), "active");
  });
  test("future start is scheduled, past end is expired, switched off is inactive", () => {
    assert.equal(offerStatus({ is_active: true, start_date: "2026-12-10", end_date: null }, "2026-12-09"), "scheduled");
    assert.equal(offerStatus({ is_active: true, start_date: null, end_date: "2026-12-08" }, "2026-12-09"), "expired");
    assert.equal(offerStatus({ is_active: false, start_date: null, end_date: null }, "2026-12-09"), "inactive");
  });
});

describe("offers shown to clients", () => {
  test("only active offers, lowest display order first", () => {
    const row = (id: string, display_order: number, extra = {}) => ({
      id, display_order, created_at: "2026-12-01", is_active: true, start_date: null, end_date: null, ...extra,
    });
    const shown = liveOffers(
      [row("c", 5), row("off", 1, { is_active: false }), row("a", 2), row("old", 0, { end_date: "2026-11-30" }), row("soon", 0, { start_date: "2027-01-01" })],
      "2026-12-09",
    );
    assert.deepEqual(shown.map((o) => o.id), ["a", "c"]);
  });
});

describe("offer form rules", () => {
  test("title is required and limited to 80 characters", () => {
    assert.deepEqual(issues({ ...base, title: "  " }), ["title"]);
    assert.deepEqual(issues({ ...base, title: "x".repeat(81) }), ["title"]);
    assert.deepEqual(issues({ ...base, title: "x".repeat(80) }), []);
  });
  test("description is limited to 300 characters", () => {
    assert.deepEqual(issues({ ...base, description: "x".repeat(301) }), ["description"]);
    assert.deepEqual(issues({ ...base, description: "x".repeat(300) }), []);
  });
  test("image offers need an image", () => {
    assert.deepEqual(issues({ ...base, offer_type: "image" }), ["image_url"]);
    assert.deepEqual(issues({ ...base, offer_type: "image", image_url: "abc-123.webp" }), []);
  });
  test("button link must be a real web link and come with a label", () => {
    assert.deepEqual(issues({ ...base, cta_label: "Shop", cta_url: "not a link" }), ["cta_url"]);
    assert.deepEqual(issues({ ...base, cta_label: "Shop", cta_url: "javascript:alert(1)" }), ["cta_url"]);
    assert.deepEqual(issues({ ...base, cta_label: "Shop", cta_url: null }), ["cta_url"]);
    assert.deepEqual(issues({ ...base, cta_label: null, cta_url: "https://example.com" }), ["cta_label"]);
    assert.deepEqual(issues({ ...base, cta_label: "Shop", cta_url: "https://example.com/sale" }), []);
  });
  test("end date can't be before start date", () => {
    assert.deepEqual(issues({ ...base, start_date: "2026-12-10", end_date: "2026-12-09" }), ["end_date"]);
  });
});
