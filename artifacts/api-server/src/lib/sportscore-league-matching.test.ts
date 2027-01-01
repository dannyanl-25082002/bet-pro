import test from "node:test";
import assert from "node:assert/strict";
import {
  findSelectedSportScoreLeague,
  isEligibleSportScoreImportMatch,
} from "./sportscore-league-matching";

const leagues = [
  { id: 1, name: "Roland-Garros - Men Singles", sportScoreSlug: "french-open-men-singles" },
  { id: 2, name: "United Cup", sportScoreSlug: "united-cup" },
];

test("matches selected leagues by exact provider slug first", () => {
  assert.equal(findSelectedSportScoreLeague({
    competition: "Different display name",
    competitionSlug: "united-cup",
  }, leagues)?.id, 2);
});

test("falls back to accent- and punctuation-insensitive names when slug is missing or revised", () => {
  assert.equal(findSelectedSportScoreLeague({
    competition: "Roland Garros Men Singles",
    competitionSlug: null,
  }, leagues)?.id, 1);
  assert.equal(findSelectedSportScoreLeague({
    competition: "Roland Garros Men Singles",
    competitionSlug: "provider-changed-slug",
  }, leagues)?.id, 1);
});

test("does not match an unselected competition", () => {
  assert.equal(findSelectedSportScoreLeague({
    competition: "ATP Challenger",
    competitionSlug: "atp-challenger",
  }, leagues), null);
});

test("accepts only complete upcoming/live fixtures with distinct participants", () => {
  const valid = {
    competition: "United Cup",
    competitionSlug: "united-cup",
    startsAt: "2027-01-02T10:00:00.000Z",
    status: "upcoming",
    home: "Team A",
    away: "Team B",
  };
  assert.equal(isEligibleSportScoreImportMatch(valid), true);
  assert.equal(isEligibleSportScoreImportMatch({ ...valid, status: "finished" }), false);
  assert.equal(isEligibleSportScoreImportMatch({ ...valid, startsAt: "invalid" }), false);
  assert.equal(isEligibleSportScoreImportMatch({ ...valid, away: "Team A" }), false);
  assert.equal(isEligibleSportScoreImportMatch({ ...valid, competition: null }), false);
});
