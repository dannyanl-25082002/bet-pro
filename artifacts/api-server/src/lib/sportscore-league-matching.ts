export interface SelectedSportScoreLeague {
  name: string;
  sportScoreSlug: string | null;
}

export interface SportScoreImportCandidate {
  competition: string | null;
  competitionSlug: string | null;
  startsAt: string | null;
  status: string;
  home: string;
  away: string;
}

/** Normalize names consistently across accents, punctuation and whitespace. */
export function normalizeSportScoreCompetitionName(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Exact provider slug wins; normalized name is a deliberate fallback. */
export function findSelectedSportScoreLeague<T extends SelectedSportScoreLeague>(
  match: Pick<SportScoreImportCandidate, "competition" | "competitionSlug">,
  selectedLeagues: T[],
): T | null {
  if (!match.competition) return null;
  const exactSlug = match.competitionSlug
    ? selectedLeagues.find(league => league.sportScoreSlug === match.competitionSlug)
    : undefined;
  if (exactSlug) return exactSlug;
  const normalizedName = normalizeSportScoreCompetitionName(match.competition);
  return selectedLeagues.find(league => normalizeSportScoreCompetitionName(league.name) === normalizedName) ?? null;
}

/** Reject malformed fixtures before any team/event rows are written. */
export function isEligibleSportScoreImportMatch(
  match: SportScoreImportCandidate,
): match is SportScoreImportCandidate & { startsAt: string } {
  if (!match.competition?.trim() || !match.startsAt || !["upcoming", "live"].includes(match.status)) return false;
  if (!Number.isFinite(Date.parse(match.startsAt))) return false;
  if (!match.home.trim() || !match.away.trim()) return false;
  return normalizeSportScoreCompetitionName(match.home) !== normalizeSportScoreCompetitionName(match.away);
}
