import test from "node:test";
import assert from "node:assert/strict";
import { isSelfAssignableCommercialStatus } from "./provider-commercial-status";

test("provider registration and metadata updates cannot self-approve commercial use", () => {
  assert.equal(isSelfAssignableCommercialStatus("approved"), false);
  assert.equal(isSelfAssignableCommercialStatus("unverified"), true);
  assert.equal(isSelfAssignableCommercialStatus("restricted"), true);
  assert.equal(isSelfAssignableCommercialStatus("rejected"), true);
  assert.equal(isSelfAssignableCommercialStatus("anything-else"), false);
  assert.equal(isSelfAssignableCommercialStatus(undefined), false);
});
