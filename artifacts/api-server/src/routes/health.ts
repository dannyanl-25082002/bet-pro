import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

// Liveness: el proceso responde. Úsalo como health check de Render.
router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

// Readiness: además comprueba la conexión con la base de datos. Úsalo en un monitor externo (UptimeRobot, etc.).
router.get("/readyz", async (req, res) => {
  try {
    await db.execute(sql`SELECT 1`);
    res.json({ status: "ok" });
  } catch (err) {
    req.log.error(err);
    res.status(503).json({ status: "unavailable" });
  }
});

export default router;
