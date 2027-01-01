export const SPORT_SCORE_STALE_UPCOMING_GRACE_MS = 6 * 60 * 60_000;
export const SPORT_SCORE_STALE_LIVE_GRACE_MS = 12 * 60 * 60_000;

/**
 * A selected provider fixture that is still marked upcoming well after its
 * scheduled start is no longer safe to publish. Keep a grace window for delays.
 */
export function isStaleUpcomingProviderEvent(
  status: string,
  startTime: Date | string,
  now = Date.now(),
): boolean {
  if (status !== "upcoming" && status !== "live") return false;
  const startsAt = startTime instanceof Date ? startTime.getTime() : Date.parse(startTime);
  const graceMs = status === "live" ? SPORT_SCORE_STALE_LIVE_GRACE_MS : SPORT_SCORE_STALE_UPCOMING_GRACE_MS;
  return Number.isFinite(startsAt) && startsAt < now - graceMs;
}
