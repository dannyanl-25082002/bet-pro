import { pool } from "@workspace/db";
import { logger } from "./lib/logger";
import { processNotificationOutbox } from "./lib/notifications";
import { refreshSelectedLiveEvents } from "./lib/sportscore-live-sync";

const DEFAULT_SYNC_INTERVAL_MS = 60_000;
const DEFAULT_OUTBOX_INTERVAL_MS = 15_000;

function readInterval(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isSafeInteger(value) && value >= 5_000 && value <= 3_600_000
    ? value
    : fallback;
}

const syncIntervalMs = readInterval("SPORTS_SYNC_INTERVAL_MS", DEFAULT_SYNC_INTERVAL_MS);
const outboxIntervalMs = readInterval("NOTIFICATION_OUTBOX_INTERVAL_MS", DEFAULT_OUTBOX_INTERVAL_MS);
const shutdownTimeoutMs = readInterval("WORKER_SHUTDOWN_TIMEOUT_MS", 30_000);

let stopping = false;
let syncPromise: Promise<void> | null = null;
let outboxPromise: Promise<void> | null = null;

function runSync(): Promise<void> {
  if (stopping) return Promise.resolve();
  if (syncPromise) return syncPromise;
  syncPromise = refreshSelectedLiveEvents()
    .then(() => logger.info({ role: "background-worker", task: "sportscore-sync", completedAt: new Date().toISOString() }, "Worker sync tick completed"))
    .catch(err => logger.error({ err, role: "background-worker", task: "sportscore-sync" }, "Worker SportScore sync failed"))
    .finally(() => { syncPromise = null; });
  return syncPromise;
}

function runOutbox(): Promise<void> {
  if (stopping) return Promise.resolve();
  if (outboxPromise) return outboxPromise;
  outboxPromise = processNotificationOutbox()
    .then(delivered => logger.info({
      role: "background-worker",
      task: "notification-outbox",
      delivered,
      completedAt: new Date().toISOString(),
    }, "Worker outbox tick completed"))
    .catch(err => logger.error({ err, role: "background-worker", task: "notification-outbox" }, "Worker notification outbox failed"))
    .finally(() => { outboxPromise = null; });
  return outboxPromise;
}

async function main(): Promise<void> {
  logger.info({
    role: "background-worker",
    syncIntervalMs,
    outboxIntervalMs,
    nodeEnv: process.env.NODE_ENV ?? "development",
    pid: process.pid,
  }, "BetPro background worker starting");

  const syncTimer = setInterval(() => { void runSync(); }, syncIntervalMs);
  const outboxTimer = setInterval(() => { void runOutbox(); }, outboxIntervalMs);

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (signal: string): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    stopping = true;
    clearInterval(syncTimer);
    clearInterval(outboxTimer);
    shutdownPromise = (async () => {
      logger.info({ signal, role: "background-worker" }, "Background worker shutdown started");
      // Bound shutdown so a stuck provider request cannot leave the service indefinitely alive.
      const forceExit = setTimeout(() => {
        logger.error({ signal, shutdownTimeoutMs, role: "background-worker" }, "Background worker shutdown timed out");
        process.exit(1);
      }, shutdownTimeoutMs);
      try {
        await Promise.allSettled([syncPromise, outboxPromise].filter((task): task is Promise<void> => task !== null));
        await pool.end();
        logger.info({ signal, role: "background-worker" }, "Background worker shutdown completed");
      } catch (err) {
        logger.error({ err, signal, role: "background-worker" }, "Background worker database shutdown failed");
        process.exitCode = 1;
      } finally {
        clearTimeout(forceExit);
      }
    })();
    return shutdownPromise;
  };

  // Install signal handlers before the first network/database operation.
  process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
  process.once("SIGINT", () => { void shutdown("SIGINT"); });

  // Start work without delaying signal registration or timer installation.
  void runSync();
  void runOutbox();
}

process.on("unhandledRejection", reason => {
  logger.error({ err: reason, role: "background-worker" }, "Background worker unhandled rejection");
});

main().catch(async err => {
  logger.error({ err, role: "background-worker" }, "Background worker failed to start");
  try { await pool.end(); } catch (closeError) {
    logger.error({ err: closeError, role: "background-worker" }, "Background worker database pool close failed");
  }
  process.exit(1);
});
