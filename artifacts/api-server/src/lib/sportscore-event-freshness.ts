export const SPORT_SCORE_STALE_UPCOMING_GRACE_MS = 6 * 60 * 60_000;

/**
 * A selected provider fixture that is still marked upcoming well after its
 * scheduled start is no longer safe to publish. Keep a grace window for delays.
 */
export function isStaleUpcomingProviderEvent(
  status: string,
  startTime: Date | string,
  now = Date.now(),
): boolean {
  if (status !== "upcoming") return false;
  const startsAt = startTime instanceof Date ? startTime.getTime() : Date.parse(startTime);
  return Number.isFinite(startsAt)
    && startsAt < now - SPORT_SCORE_STALE_UPCOMING_GRACE_MS;
}
