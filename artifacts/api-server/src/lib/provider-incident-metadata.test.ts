import test from "node:test";
import assert from "node:assert/strict";
import { buildSystemProviderIncidentMetadata } from "./provider-incident-metadata";

test("provider incident payload cannot override the system actor identity", () => {
  const metadata = buildSystemProviderIncidentMetadata({
    reason: "provider_result_changed_during_settlement",
    actorType: "admin",
    provider: "untrusted-provider",
  });
  assert.equal(metadata.actorType, "system");
  assert.equal(metadata.provider, "SportScore");
  assert.equal(metadata.reason, "provider_result_changed_during_settlement");
});
