import assert from "node:assert/strict";
import test from "node:test";
import { requiresSecondWithdrawalApproval } from "./withdrawal-approval";

test("requires two approvals at or above the configured threshold", () => {
  assert.equal(requiresSecondWithdrawalApproval({ action: "completed", persistedRequirement: false, firstApproverId: null, amount: 1000, threshold: 1000 }), true);
});

test("does not require a second approval below the threshold when none was recorded", () => {
  assert.equal(requiresSecondWithdrawalApproval({ action: "completed", persistedRequirement: false, firstApproverId: null, amount: 999.99, threshold: 1000 }), false);
});

test("keeps the requirement after the threshold is disabled", () => {
  assert.equal(requiresSecondWithdrawalApproval({ action: "completed", persistedRequirement: true, firstApproverId: 12, amount: 1000, threshold: 0 }), true);
});

test("keeps the requirement after the threshold is raised", () => {
  assert.equal(requiresSecondWithdrawalApproval({ action: "completed", persistedRequirement: true, firstApproverId: 12, amount: 1000, threshold: 5000 }), true);
});

test("a recorded first approver alone preserves the two-person rule", () => {
  assert.equal(requiresSecondWithdrawalApproval({ action: "completed", persistedRequirement: false, firstApproverId: 12, amount: 100, threshold: 0 }), true);
});

test("a rejection never triggers second approval", () => {
  assert.equal(requiresSecondWithdrawalApproval({ action: "rejected", persistedRequirement: true, firstApproverId: 12, amount: 1000, threshold: 0 }), false);
});
