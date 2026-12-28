export const SPORTS_CATALOG = [
  { code: "football", name: "Fútbol", slug: "futbol", icon: "⚽" },
  { code: "basketball", name: "Baloncesto", slug: "baloncesto", icon: "🏀" },
  { code: "tennis", name: "Tenis", slug: "tenis", icon: "🎾" },
  { code: "baseball", name: "Béisbol", slug: "beisbol", icon: "⚾" },
  { code: "volleyball", name: "Voleibol", slug: "voleibol", icon: "🏐" },
  { code: "combat", name: "MMA / Boxeo", slug: "mma-boxeo", icon: "🥊" },
] as const;

export type SportCode = typeof SPORTS_CATALOG[number]["code"];
export type NormalizedEventStatus = "upcoming" | "live" | "finished" | "cancelled" | "suspended";
export type ParticipantRole = "home" | "away" | "competitor" | "fighter" | "player";

export interface NormalizedParticipant {
  externalId: string;
  name: string;
  role: ParticipantRole;
  country?: string | null;
  imageUrl?: string | null;
}

export interface NormalizedSportsEvent {
  externalId: string;
  sport: SportCode;
  competition: { externalId: string; name: string; country?: string | null };
  participants: NormalizedParticipant[];
  startsAt: string;
  status: NormalizedEventStatus;
  score?: { home?: number | null; away?: number | null; detail?: Record<string, unknown> | null };
  sourceUpdatedAt?: string | null;
}

export interface ProviderAdapter {
  readonly code: string;
  readonly name: string;
  readonly supportsLive: boolean;
  readonly minPollIntervalSeconds: number;
  fetchEvents(input: {
    sport: SportCode;
    from: Date;
    to: Date;
    liveOnly?: boolean;
  }): Promise<NormalizedSportsEvent[]>;
}

/** Provider polling must never exceed the provider's documented frequency. */
export function safePollIntervalSeconds(configured: number, providerMinimum: number): number {
  const values = [configured, providerMinimum].map(Number);
  if (values.some(value => !Number.isFinite(value) || value < 15)) {
    throw new Error("SPORTS_PROVIDER_INVALID_POLL_INTERVAL");
  }
  return Math.max(...values);
}

const EVENT_STATUSES: readonly string[] = ["upcoming", "live", "finished", "cancelled", "suspended"];
const PARTICIPANT_ROLES: readonly string[] = ["home", "away", "competitor", "fighter", "player"];

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
    && Number.isFinite(Date.parse(value));
}

function isValidScoreValue(value: unknown): boolean {
  return value === undefined || value === null
    || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

/** Reject malformed or incomplete provider payloads before they reach persistence. */
export function isValidNormalizedEvent(event: NormalizedSportsEvent): boolean {
  if (!event || typeof event !== "object") return false;
  if (!isNonEmptyString(event.externalId)) return false;
  if (!SPORTS_CATALOG.some(sport => sport.code === event.sport)) return false;
  if (!event.competition || typeof event.competition !== "object"
    || !isNonEmptyString(event.competition.externalId)
    || !isNonEmptyString(event.competition.name)) return false;
  if (!isValidTimestamp(event.startsAt)) return false;
  if (!EVENT_STATUSES.includes(event.status)) return false;
  if (!Array.isArray(event.participants) || event.participants.length < 2) return false;

  const participantIds = new Set<string>();
  for (const participant of event.participants) {
    if (!participant || typeof participant !== "object"
      || !isNonEmptyString(participant.externalId)
      || !isNonEmptyString(participant.name)
      || !PARTICIPANT_ROLES.includes(participant.role)) return false;
    if (participantIds.has(participant.externalId)) return false;
    participantIds.add(participant.externalId);
    if (participant.country !== undefined && participant.country !== null && typeof participant.country !== "string") return false;
    if (participant.imageUrl !== undefined && participant.imageUrl !== null && typeof participant.imageUrl !== "string") return false;
  }

  if (event.score !== undefined) {
    if (!event.score || typeof event.score !== "object"
      || !isValidScoreValue(event.score.home)
      || !isValidScoreValue(event.score.away)
      || (event.score.detail !== undefined && event.score.detail !== null
        && (typeof event.score.detail !== "object" || Array.isArray(event.score.detail)))) return false;
  }
  if (event.sourceUpdatedAt !== undefined && event.sourceUpdatedAt !== null
    && !isValidTimestamp(event.sourceUpdatedAt)) return false;

  return true;
}
