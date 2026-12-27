import { Router, type IRouter } from "express";
import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { HealthCheckResponse } from "@workspace/api-zod";
import { isDraining } from "../lib/runtime-state";
import { renderPrometheusMetrics } from "../lib/http-metrics";

const router: IRouter = Router();

// Liveness: el proceso está vivo. No consulta dependencias externas.
router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.setHeader("Cache-Control", "no-store");
  res.json(data);
});

// Readiness: comprueba que la instancia acepta tráfico y puede acceder a PostgreSQL.
router.get("/readyz", async (req, res) => {
  if (isDraining()) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).json({ status: "draining" });
  }
  try {
    await db.execute(sql`SELECT 1`);
    res.setHeader("Cache-Control", "no-store");
    return res.json({ status: "ok" });
  } catch (err) {
    req.log.error({ err }, "Readiness check failed");
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).json({ status: "unavailable" });
  }
});

// Métricas Prometheus: endpoint deshabilitado hasta configurar un token de solo lectura.
router.get("/metrics", (req, res) => {
  const configuredToken = process.env.METRICS_TOKEN;
  const suppliedToken = req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!configuredToken || configuredToken.length < 32) return res.sendStatus(404);
  const expected = Buffer.from(configuredToken);
  const supplied = Buffer.from(suppliedToken);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return res.sendStatus(404);
  }
  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.send(renderPrometheusMetrics());
});

export default router;
