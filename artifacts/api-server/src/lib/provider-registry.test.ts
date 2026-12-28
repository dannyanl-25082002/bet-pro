import test from "node:test";
import assert from "node:assert/strict";
import { SPORTS_PROVIDER_CANDIDATES, evaluateProviderReadiness } from "./provider-registry";

test("provider candidate catalog covers the six requested BetPro sports across candidates", () => {
  const sports = new Set(SPORTS_PROVIDER_CANDIDATES.flatMap(candidate => candidate.supportedSports));
  for (const sport of ["football", "basketball", "tennis", "baseball", "volleyball", "combat"]) {
    assert.equal(sports.has(sport as never), true, `missing candidate coverage for ${sport}`);
  }
});

test("providers are blocked by default until all legal and technical reviews pass", () => {
  for (const candidate of SPORTS_PROVIDER_CANDIDATES) {
    const result = evaluateProviderReadiness(candidate, {
      commercialApproved: false,
      bettingUseApproved: false,
      jurisdictionApproved: false,
      adapterVerified: false,
      credentialConfigured: false,
    });
    assert.equal(result.ready, false);
    assert.ok(result.blockers.length >= 4);
  }
});

test("Realtime Sports API remains blocked for wagering use", () => {
  const candidate = SPORTS_PROVIDER_CANDIDATES.find(item => item.code === "realtime-sports-api")!;
  const result = evaluateProviderReadiness(candidate, {
    commercialApproved: true,
    bettingUseApproved: true,
    jurisdictionApproved: true,
    adapterVerified: true,
    credentialConfigured: true,
  });
  assert.equal(result.ready, false);
  assert.match(result.blockers.join(" "), /no permite usar sus datos para decisiones de apuestas/i);
});

test("SportScore can only pass after explicit wagering, jurisdiction, and technical approval", () => {
  const candidate = SPORTS_PROVIDER_CANDIDATES.find(item => item.code === "sportscore")!;
  const result = evaluateProviderReadiness(candidate, {
    commercialApproved: true,
    bettingUseApproved: true,
    jurisdictionApproved: true,
    adapterVerified: true,
    credentialConfigured: false,
  });
  assert.equal(result.ready, true);
});
