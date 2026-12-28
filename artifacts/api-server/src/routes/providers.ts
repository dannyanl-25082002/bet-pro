import { Router } from "express";
import { db, sportsProvidersTable, providerSyncRunsTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { SPORTS_CATALOG } from "../lib/sports-provider";
import { SPORTS_PROVIDER_CANDIDATES } from "../lib/provider-registry";

const router = Router();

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
