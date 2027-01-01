import test from "node:test";
import assert from "node:assert/strict";
import {
  clearSportScoreCache,
  SPORT_SCORE_DAILY_REQUEST_BUDGET,
  getSportScoreMatches,
  normalizeSportScoreMatches,
  setSportScoreRequestBudgetForTests,
} from "./sportscore-adapter";

test("normalizes documented SportScore match fields and excludes provider odds", () => {
  const matches = normalizeSportScoreMatches({
    matches: [{
      id: "match-1",
      slug: "home-v-away",
      home: "Home FC",
      away: "Away FC",
      home_score: "2",
      away_score: 1,
      status_text: "Live",
      kickoff: "2026-12-28T12:00:00Z",
      competition: "Premier League",
      odds: [{ value: 1.2 }],
    }],
  }, "football");

  assert.equal(matches.length, 1);
  assert.equal(matches[0].externalId, "match-1");
  assert.equal(matches[0].home, "Home FC");
  assert.equal(matches[0].away, "Away FC");
  assert.equal(matches[0].homeScore, 2);
  assert.equal(matches[0].awayScore, 1);
  assert.equal(matches[0].status, "live");
  assert.equal(matches[0].competition, "Premier League");
  assert.equal("odds" in matches[0], false);
});

test("normalizes the Spanish SportScore partidos envelope and localized field names", () => {
  const matches = normalizeSportScoreMatches({
    deporte: "fútbol",
    conteo: 1,
    partidos: [{
      url: "/football/match/league/home-away/match-123/",
      local: "Equipo local",
      visitante: "Equipo visitante",
      "marcador local": "2",
      "marcador visitante": "1",
      estado: "Finalizado",
      "texto de estado": "Partido finalizado",
      hora: "2026-12-28T18:30:00Z",
      competición: "Liga de prueba",
      "logotipo local": "https://example.com/home.png",
      "logotipo visitante": "https://example.com/away.png",
    }],
  }, "football");

  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0], {
    externalId: "match-123",
    slug: null,
    sport: "football",
    home: "Equipo local",
    away: "Equipo visitante",
    homeScore: 2,
    awayScore: 1,
    status: "finished",
    statusText: "Partido finalizado",
    startsAt: "2026-12-28T18:30:00.000Z",
    competition: "Liga de prueba",
    competitionSlug: null,
    homeLogo: "https://example.com/home.png",
    awayLogo: "https://example.com/away.png",
  });
});

test("supports object-shaped participant names and localized live states", () => {
  const matches = normalizeSportScoreMatches({
    matches: [{
      id: 42,
      slug: "fixture-42",
      home: { name: "Home Club" },
      away: { short_name: "Away Club" },
      home_score: 0,
      away_score: "3",
      status: "En juego",
      kickoff: "2026-12-28T19:00:00Z",
      competition: { title: "Cup" },
    }],
  }, "football");

  assert.equal(matches.length, 1);
  assert.equal(matches[0].externalId, "42");
  assert.equal(matches[0].slug, "fixture-42");
  assert.equal(matches[0].home, "Home Club");
  assert.equal(matches[0].away, "Away Club");
  assert.equal(matches[0].homeScore, 0);
  assert.equal(matches[0].awayScore, 3);
  assert.equal(matches[0].status, "live");
  assert.equal(matches[0].competition, "Cup");
});

test("recognizes Spanish postponed and cancelled states and skips incomplete rows", () => {
  const matches = normalizeSportScoreMatches({
    partidos: [
      { slug: "p1", local: "A", visitante: "B", estado: "Aplazado" },
      { slug: "p2", local: "C", visitante: "D", estado: "Cancelado" },
      { slug: "invalid", local: "Missing away team" },
    ],
  }, "football");

  assert.equal(matches.length, 2);
  assert.equal(matches[0].status, "suspended");
  assert.equal(matches[1].status, "cancelled");
});

test("accepts a top-level array and does not invent dates for time-only values", () => {
  const matches = normalizeSportScoreMatches([
    { id: "p3", local: "A", visitante: "B", hora: "20:30", estado: "Programado" },
  ], "football");

  assert.equal(matches.length, 1);
  assert.equal(matches[0].startsAt, null);
  assert.equal(matches[0].status, "upcoming");
});

test("ignores incomplete or malformed provider rows", () => {
  const matches = normalizeSportScoreMatches({
    matches: [
      { id: "missing-away", home: "Home FC" },
      null,
      { id: "valid", home: { name: "Home FC" }, away: { name: "Away FC" }, status_text: "Finished" },
    ],
  }, "basketball");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].status, "finished");
});

test("keeps upcoming and live fixture statuses recognizable", () => {
  const matches = normalizeSportScoreMatches({
    fixtures: [
      { id: "finished", home: "Old A", away: "Old B", status: "FT", time: "2026-12-28T10:00:00Z" },
      { id: "live", home: "Live A", away: "Live B", status: "1H", time: "2026-12-28T12:00:00Z" },
      { id: "next", home: "Next A", away: "Next B", status: "NS", time: "2026-12-29T18:00:00Z" },
    ],
  }, "football");
  assert.equal(matches.length, 3);
  assert.equal(matches[0].status, "finished");
  assert.equal(matches[1].status, "live");
  assert.equal(matches[2].status, "upcoming");
});

test("refreshes today's fixtures each minute and tomorrow's fixtures every 30 minutes", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => true);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (input) => {
    calls += 1;
    const url = new URL(String(input));
    const date = url.searchParams.get("date");
    return new Response(JSON.stringify({ fixtures: [
      { id: date + "-finished", home: "Old A", away: "Old B", status: "FT", time: date + "T10:00:00Z" },
      { id: date + "-next", home: "A", away: "B", status: "NS", time: date + "T18:00:00Z" },
    ] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const now = Date.parse("2026-12-28T12:00:00Z");
    const [first, second] = await Promise.all([
      getSportScoreMatches("tennis", 10, now),
      getSportScoreMatches("tennis", 1, now),
    ]);
    const withFinished = await getSportScoreMatches("tennis", 10, now, true);
    assert.equal(first.cacheHit, false);
    assert.equal(second.cacheHit, true);
    assert.equal(calls, 4, "today, the prior two days and tomorrow are cached on the first refresh");
    assert.equal(first.matches.length, 2);
    assert.equal(second.matches.length, 1);
    assert.equal(withFinished.matches.length, 6, "includes the previous two days plus today and tomorrow final fixtures");
    assert.equal(withFinished.matches.filter(match => match.status === "finished").length, 4, "includes both prior-day finished fixtures and today/tomorrow final statuses");

    await getSportScoreMatches("tennis", 10, now + 60_001);
    assert.equal(calls, 5, "today refreshes after 60 seconds while prior-day and tomorrow caches remain cached");
    await getSportScoreMatches("tennis", 10, now + 30 * 60_000 + 1);
    assert.equal(calls, 9, "today, both prior days and tomorrow refresh after the 30-minute cache expires");
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});


test("retains and refreshes prior-day finished fixtures after UTC midnight", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => true);
  const originalFetch = globalThis.fetch;
  const requestedDates: string[] = [];
  globalThis.fetch = (async input => {
    const date = new URL(String(input)).searchParams.get("date")!;
    requestedDates.push(date);
    return new Response(JSON.stringify({ fixtures: [{
      id: date + "-match", home: "Home FC", away: "Away FC",
      home_score: 2, away_score: 1, status: "FT", time: date + "T20:00:00Z",
    }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await getSportScoreMatches("football", 20, Date.parse("2026-12-28T23:50:00Z"), true);
    const afterMidnight = await getSportScoreMatches("football", 20, Date.parse("2026-12-29T00:10:00Z"), true);
    assert.ok(requestedDates.includes("2026-12-28"), "the previous calendar day is fetched again");
    assert.ok(afterMidnight.matches.some(match => match.externalId === "2026-12-28-match" && match.status === "finished"),
      "the prior-day final result remains available to the live synchronizer");
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});

test("backs off after a failed refresh and serves the last successful fixtures", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => true);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let failToday = false;
  globalThis.fetch = (async input => {
    calls += 1;
    const url = new URL(String(input));
    const date = url.searchParams.get("date");
    if (failToday && date === "2026-12-28") {
      return new Response("provider unavailable", { status: 503 });
    }
    return new Response(JSON.stringify({ fixtures: [
      { id: date + "-next", home: "A", away: "B", status: "NS", time: date + "T18:00:00Z" },
    ] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  try {
    const now = Date.parse("2026-12-28T12:00:00Z");
    const initial = await getSportScoreMatches("tennis", 10, now);
    assert.equal(initial.matches.length, 2);
    assert.equal(calls, 4, "initial cache also stores the previous two days for finality recovery");

    failToday = true;
    const stale = await getSportScoreMatches("tennis", 10, now + 60_001);
    assert.equal(calls, 5, "one failed refresh is attempted after today TTL expires");
    assert.equal(stale.matches.length, 2, "last successful fixtures remain available");

    const retryWindow = await getSportScoreMatches("tennis", 10, now + 90_000);
    assert.equal(calls, 5, "failed refresh is not retried during the one-minute backoff");
    assert.equal(retryWindow.matches.length, 2);
    assert.equal(retryWindow.cachedAt, initial.cachedAt, "stale payload is not presented as freshly updated");
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});

test("enforces the shared daily budget before contacting SportScore", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => false);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  try {
    assert.equal(SPORT_SCORE_DAILY_REQUEST_BUDGET, 8_000);
    await assert.rejects(
      getSportScoreMatches("football", 10, Date.parse("2026-12-30T12:00:00Z")),
      /SPORTSCORE_DAILY_REQUEST_BUDGET_EXHAUSTED/,
    );
    assert.equal(calls, 0, "provider is not contacted after the shared budget is exhausted");
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});

test("normalizes provider tournament slugs for exact selected-competition matching", () => {
  const matches = normalizeSportScoreMatches({
    matches: [{
      id: "tennis-1",
      home: { name: "Player One" },
      away: { name: "Player Two" },
      status_text: "Live",
      competition: { name: "Australian Open", slug: "australian-open-men-singles" },
    }],
  }, "tennis");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].competition, "Australian Open");
  assert.equal(matches[0].competitionSlug, "australian-open-men-singles");
});


test("returns more than 50 fixtures when the caller requests a larger bounded page", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => true);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async input => {
    const date = new URL(String(input)).searchParams.get("date")!;
    const fixtures = Array.from({ length: 75 }, (_, index) => ({
      id: `${date}-fixture-${index}`,
      home: `Home ${index}`,
      away: `Away ${index}`,
      status: "NS",
      time: `${date}T18:00:00Z`,
    }));
    return new Response(JSON.stringify({ fixtures }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const now = Date.parse("2026-12-28T12:00:00Z");
    const result = await getSportScoreMatches("football", 100, now);
    assert.equal(result.matches.length, 100);
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});

test("keeps finished results ahead of upcoming fixtures when the sync feed is bounded", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => true);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async input => {
    const date = new URL(String(input)).searchParams.get("date")!;
    const fixtures = [
      ...Array.from({ length: 8 }, (_, index) => ({
        id: `${date}-finished-${index}`, home: `Final Home ${index}`, away: `Final Away ${index}`,
        status: "FT", home_score: 1, away_score: 0, time: `${date}T08:00:00Z`,
      })),
      ...Array.from({ length: 80 }, (_, index) => ({
        id: `${date}-upcoming-${index}`, home: `Next Home ${index}`, away: `Next Away ${index}`,
        status: "NS", time: `${date}T18:00:00Z`,
      })),
    ];
    return new Response(JSON.stringify({ fixtures }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const result = await getSportScoreMatches("football", 10, Date.parse("2026-12-28T12:00:00Z"), true);
    assert.equal(result.matches.length, 10);
    assert.ok(result.matches.every(match => match.status === "finished"),
      "finished results are not crowded out by a large upcoming schedule");
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});

test("recovers final results from two calendar days earlier after restart or midnight rollover", async () => {
  clearSportScoreCache();
  setSportScoreRequestBudgetForTests(async () => true);
  const originalFetch = globalThis.fetch;
  const requestedDates: string[] = [];
  globalThis.fetch = (async input => {
    const date = new URL(String(input)).searchParams.get("date")!;
    requestedDates.push(date);
    return new Response(JSON.stringify({ fixtures: [{
      id: date + "-final", home: "Home FC", away: "Away FC",
      home_score: 2, away_score: 1, status: "FT", time: date + "T20:00:00Z",
    }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const result = await getSportScoreMatches("football", 20, Date.parse("2027-01-01T00:10:00Z"), true);
    assert.ok(requestedDates.includes("2026-12-30"), "the two-days-prior date is fetched explicitly");
    assert.ok(result.matches.some(match => match.externalId === "2026-12-30-final" && match.status === "finished"),
      "the Dec 30 final result remains available on Jan 1");
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
    setSportScoreRequestBudgetForTests();
  }
});
