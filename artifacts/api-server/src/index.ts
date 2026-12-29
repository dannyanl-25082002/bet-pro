import app from "./app";
import { logger } from "./lib/logger";
import { beginDraining } from "./lib/runtime-state";
import { runMigrations } from "./lib/migrate";
import { pool } from "@workspace/db";
import { initializeSuperAdminFromEnvironment } from "./routes/admin-bootstrap";
import { attachLiveSocket } from "./lib/live-socket";

const rawPort = process.env["PORT"];
if (!rawPort) throw new Error("PORT environment variable is required but was not provided.");

const port = Number(rawPort);
if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const configuredShutdownTimeout = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000);
const shutdownTimeoutMs = Number.isInteger(configuredShutdownTimeout)
  && configuredShutdownTimeout >= 1_000
  && configuredShutdownTimeout <= 120_000
  ? configuredShutdownTimeout
  : 10_000;

async function main() {
  // Las migraciones se aplican antes de que el servidor empiece a atender peticiones.
  if (process.env.RUN_MIGRATIONS !== "false") await runMigrations();

  // No se expone HTTP hasta comprobar/inicializar el primer superadministrador.
  const bootstrapStatus = await initializeSuperAdminFromEnvironment();
  if (bootstrapStatus === "created") {
    logger.info("Primer superadministrador creado desde variables de entorno");
  } else if (bootstrapStatus === "already-exists") {
    logger.info("Bootstrap omitido: ya existe un superadministrador");
  }

  const server = app.listen(port, () => {
    logger.info({ port, nodeEnv: process.env.NODE_ENV ?? "development" }, "Server listening");
    // Los proveedores se activarán desde el registro multideporte cuando su uso
    // comercial y jurisdiccional esté aprobado. No se consulta API-Football aquí.
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    beginDraining();
    logger.info({ signal, timeoutMs: shutdownTimeoutMs }, "Graceful shutdown started");

    const forceExit = setTimeout(() => {
      logger.error({ signal, timeoutMs: shutdownTimeoutMs }, "Graceful shutdown timed out");
      process.exit(1);
    }, shutdownTimeoutMs);
    forceExit.unref();

    server.close((error) => {
      if (error) {
        logger.error({ err: error }, "HTTP server close failed");
        process.exitCode = 1;
      }
      pool.end()
        .catch((err) => {
          logger.error({ err }, "Database pool close failed");
          process.exitCode = 1;
        })
        .finally(() => {
          clearTimeout(forceExit);
          logger.info({ signal }, "Graceful shutdown completed");
        });
    });
    server.closeIdleConnections();
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Promesa rechazada sin manejar");
});

main().catch((err) => {
  logger.error({ err }, "No se pudo iniciar el servidor");
  process.exit(1);
});
