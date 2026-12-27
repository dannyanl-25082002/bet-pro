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

export interface NormalizedParticipant {
  externalId: string;
  name: string;
  role: "home" | "away" | "competitor" | "fighter" | "player";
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

export function isValidNormalizedEvent(event: NormalizedSportsEvent): boolean {
  if (!event.externalId.trim() || !event.competition.externalId.trim() || !event.competition.name.trim()) return false;
  if (!Number.isFinite(new Date(event.startsAt).getTime())) return false;
  if (!SPORTS_CATALOG.some(sport => sport.code === event.sport)) return false;
  if (event.participants.length < 2 || event.participants.some(item => !item.externalId.trim() || !item.name.trim())) return false;
  return true;
}
