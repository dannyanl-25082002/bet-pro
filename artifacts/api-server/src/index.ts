import app from "./app";
import { logger } from "./lib/logger";
import { beginDraining } from "./lib/runtime-state";
import { runMigrations } from "./lib/migrate";
import { pool } from "@workspace/db";
import { initializeSuperAdminFromEnvironment } from "./routes/admin-bootstrap";
import { attachLiveSocket } from "./lib/live-socket";
import { refreshSelectedLiveEvents } from "./lib/sportscore-live-sync";
import { processNotificationOutbox } from "./lib/notifications";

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

  // Conserva una sola ejecución por tarea y permite esperar su finalización al apagar.
  let providerSyncPromise: Promise<void> | null = null;
  let notificationOutboxPromise: Promise<void> | null = null;

  const runProviderSync = (label: string): Promise<void> => {
    if (providerSyncPromise) return providerSyncPromise;
    providerSyncPromise = refreshSelectedLiveEvents()
      .catch(err => logger.error({ err }, label))
      .finally(() => { providerSyncPromise = null; });
    return providerSyncPromise;
  };

  const runNotificationOutbox = (label: string): Promise<void> => {
    if (notificationOutboxPromise) return notificationOutboxPromise;
    notificationOutboxPromise = processNotificationOutbox()
      .then(() => undefined)
      .catch(err => logger.error({ err }, label))
      .finally(() => { notificationOutboxPromise = null; });
    return notificationOutboxPromise;
  };

  const server = app.listen(port, () => {
    logger.info({ port, nodeEnv: process.env.NODE_ENV ?? "development" }, "Server listening");
    // A separate background worker can own scheduled jobs. Keep the legacy
    // in-process mode as the default until the worker is actually provisioned.
    if (process.env.BACKGROUND_JOBS_ENABLED !== "false") {
      void runProviderSync("Initial SportScore sync failed");
      void runNotificationOutbox("Initial notification outbox delivery failed");
    }
  });
  const backgroundJobsEnabled = process.env.BACKGROUND_JOBS_ENABLED !== "false";
  const providerSyncTimer = backgroundJobsEnabled
    ? setInterval(() => {
        void runProviderSync("Scheduled SportScore sync failed");
      }, 60_000)
    : undefined;
  providerSyncTimer?.unref();

  const notificationOutboxTimer = backgroundJobsEnabled
    ? setInterval(() => {
        void runNotificationOutbox("Scheduled notification outbox delivery failed");
      }, 15_000)
    : undefined;
  notificationOutboxTimer?.unref();

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    beginDraining();
    clearInterval(providerSyncTimer);
    clearInterval(notificationOutboxTimer);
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
      void (async () => {
        // Do not close PostgreSQL while an in-flight sync or outbox batch is still using it.
        await Promise.allSettled(
          [providerSyncPromise, notificationOutboxPromise]
            .filter((task): task is Promise<void> => task !== null),
        );
        await pool.end();
      })()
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
