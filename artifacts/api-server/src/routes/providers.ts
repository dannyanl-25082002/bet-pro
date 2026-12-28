import { Router } from "express";
import { db, sportsProvidersTable, providerSyncRunsTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { SPORTS_CATALOG } from "../lib/sports-provider";
import { SPORTS_PROVIDER_CANDIDATES } from "../lib/provider-registry";
import { getSportScoreMatches, type SportScoreSport } from "../lib/sportscore-adapter";

const router = Router();
const SPORT_SCORE_SPORTS = new Set<SportScoreSport>(["football", "basketball", "tennis"]);

// The catalog is public metadata; provider configuration and operational status are staff-only.
router.get("/catalog", (_req, res) => res.json(SPORTS_CATALOG));

// Candidate sources are informational only. They are not registered, enabled, or polled by this endpoint.
router.get("/candidates", requirePermission("events.manage"), (_req, res) => {
  return res.json({
    data: SPORTS_PROVIDER_CANDIDATES.map(candidate => ({
      ...candidate,
      supportedSports: candidate.supportedSports,
      activationAllowed: false,
    })),
    message: "Los candidatos no están habilitados. La activación requiere revisión comercial, autorización de apuestas y jurisdicción.",
  });
});

// Read-only public score feed. No events, odds, bets, wallets or settlement records are written.
router.get("/sportscore/matches", async (req, res) => {
  const sport = typeof req.query.sport === "string" ? req.query.sport : "";
  if (!SPORT_SCORE_SPORTS.has(sport as SportScoreSport)) {
    return res.status(400).json({
      error: "SPORTSCORE_UNSUPPORTED_SPORT",
      message: "SportScore solo ofrece fútbol, baloncesto y tenis para este proyecto.",
    });
  }
  const rawLimit = req.query.limit === undefined ? 30 : Number(req.query.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    return res.status(400).json({ error: "SPORTSCORE_INVALID_LIMIT", message: "limit debe estar entre 1 y 50." });
  }

  try {
    const result = await getSportScoreMatches(sport as SportScoreSport, rawLimit);
    return res.json({
      provider: "SportScore",
      sport,
      data: result.matches,
      cachedAt: result.cachedAt,
      cacheHit: result.cacheHit,
      cacheSeconds: 60,
      usage: "display_only",
      attribution: { text: "Powered by SportScore", url: "https://sportscore.com/" },
      warning: "Datos informativos. No utilizar para crear cuotas, aceptar apuestas ni liquidar resultados.",
    });
  } catch (error) {
    req.log.warn({ err: error, sport }, "SportScore feed request failed");
    return res.status(502).json({
      error: "SPORTSCORE_UPSTREAM_UNAVAILABLE",
      message: "SportScore no está disponible temporalmente. Los eventos y las cuotas existentes no se han modificado.",
    });
  }
});

router.get("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const providers = await db.select().from(sportsProvidersTable).orderBy(sportsProvidersTable.name);
    const result = await Promise.all(providers.map(async provider => {
      const [lastRun] = await db.select().from(providerSyncRunsTable)
        .where(eq(providerSyncRunsTable.providerId, provider.id))
        .orderBy(desc(providerSyncRunsTable.startedAt)).limit(1);
      return { ...provider, lastRun: lastRun ?? null };
    }));
    return res.json({ data: result });
  } catch (error) {
    req.log.error({ err: error }, "Unable to read sports provider registry");
    return res.status(500).json({ error: "No se pudo consultar el registro de proveedores" });
  }
});

export default router;
