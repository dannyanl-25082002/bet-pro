import { Router } from "express";
import { db, sportsProvidersTable, providerSyncRunsTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { SPORTS_CATALOG } from "../lib/sports-provider";

const router = Router();

// The catalog is public metadata; provider configuration and operational status are staff-only.
router.get("/catalog", (_req, res) => res.json(SPORTS_CATALOG));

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
