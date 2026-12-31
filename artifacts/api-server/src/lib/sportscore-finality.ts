export const SPORT_SCORE_FINALITY_GRACE_MS = 5 * 60_000;

export type ProviderFinality = {
  provider: "SportScore";
  externalId: string;
  homeScore: number;
  awayScore: number;
  firstSeenAt: string;
  lastSeenAt: string;
  statusText: string;
  revision: number;
  settlementStartedAt?: string;
  settlementLeaseUntil?: string;
};

export function readProviderMetadata(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : { sourceDetails: value };
  } catch {
    return { sourceDetails: value };
  }
}

export function readProviderFinality(metadata: Record<string, unknown>): ProviderFinality | null {
  const value = metadata.providerFinality;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.provider !== "SportScore" || typeof row.externalId !== "string" || !row.externalId
    || !Number.isSafeInteger(row.homeScore) || Number(row.homeScore) < 0
    || !Number.isSafeInteger(row.awayScore) || Number(row.awayScore) < 0
    || typeof row.firstSeenAt !== "string" || !Number.isFinite(Date.parse(row.firstSeenAt))
    || typeof row.lastSeenAt !== "string" || !Number.isFinite(Date.parse(row.lastSeenAt))
    || typeof row.statusText !== "string"
    || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1) return null;
  if (row.settlementStartedAt !== undefined && (typeof row.settlementStartedAt !== "string" || !Number.isFinite(Date.parse(row.settlementStartedAt)))) return null;
  if (row.settlementLeaseUntil !== undefined && (typeof row.settlementLeaseUntil !== "string" || !Number.isFinite(Date.parse(row.settlementLeaseUntil)))) return null;
  return row as ProviderFinality;
}

export function isProviderResultReviewRequired(metadata: Record<string, unknown>): boolean {
  return metadata.providerResultReviewRequired === true;
}

export function isProviderFinalityMature(finality: ProviderFinality, now = Date.now()): boolean {
  const firstSeen = Date.parse(finality.firstSeenAt);
  return Number.isFinite(firstSeen) && now - firstSeen >= SPORT_SCORE_FINALITY_GRACE_MS;
}

/** A claimed final result remains eligible for retry after a process interruption. */
export function isProviderSettlementResumable(finality: ProviderFinality, now = Date.now()): boolean {
  return Boolean(finality.settlementStartedAt)
    && isProviderFinalityMature(finality, now)
    && (!finality.settlementLeaseUntil || Date.parse(finality.settlementLeaseUntil) <= now);
}

export function updateProviderFinality(
  metadata: Record<string, unknown>,
  incoming: { externalId: string; homeScore: number; awayScore: number; statusText: string },
  now = new Date(),
): { metadata: Record<string, unknown>; finality: ProviderFinality; corrected: boolean } {
  const current = readProviderFinality(metadata);
  const corrected = Boolean(current && (
    current.externalId !== incoming.externalId
    || current.homeScore !== incoming.homeScore
    || current.awayScore !== incoming.awayScore
  ));
  const timestamp = now.toISOString();
  const finality: ProviderFinality = {
    provider: "SportScore",
    externalId: incoming.externalId,
    homeScore: incoming.homeScore,
    awayScore: incoming.awayScore,
    firstSeenAt: current && !corrected ? current.firstSeenAt : timestamp,
    lastSeenAt: timestamp,
    statusText: incoming.statusText.slice(0, 120),
    revision: current ? current.revision + (corrected ? 1 : 0) : 1,
  };
  return {
    metadata: { ...metadata, providerFinality: finality },
    finality,
    corrected,
  };
}
