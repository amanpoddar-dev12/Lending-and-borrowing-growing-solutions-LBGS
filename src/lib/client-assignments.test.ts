import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { assignedEmployeeNames } from "./client-assignments";
import { normalizeIndianPhone } from "./phone";

describe("Assigned Employee export column", () => {
  test("shows the employee's full name", () => {
    assert.equal(assignedEmployeeNames({ client_employees: [{ profiles: { name: "Sanjay Kumar" } }] }), "Sanjay Kumar");
  });
  test("shows Unassigned when no employee is assigned", () => {
    assert.equal(assignedEmployeeNames({ client_employees: [] }), "Unassigned");
  });
});

describe("+91 mobile numbers", () => {
  test("stores a 10-digit number with the +91 prefix", () => {
    assert.equal(normalizeIndianPhone("9876543210"), "+919876543210");
  });
});
