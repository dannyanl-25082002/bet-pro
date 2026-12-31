import { pool } from "@workspace/db";
import { hostname } from "node:os";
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
const workerId = `${process.env.RENDER_INSTANCE_ID ?? hostname()}:${process.pid}`;

async function recordHeartbeat(task: string, status: "starting" | "healthy" | "degraded" | "stopped", error?: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : error === undefined ? null : String(error);
  try {
    await pool.query(`INSERT INTO background_worker_heartbeats (worker_id, task, status, last_seen_at, last_error)
      VALUES ($1, $2, $3, now(), $4)
      ON CONFLICT (worker_id, task) DO UPDATE SET status = EXCLUDED.status,
        last_seen_at = EXCLUDED.last_seen_at, last_error = EXCLUDED.last_error`,
    [workerId, task, status, message?.slice(0, 1000) ?? null]);
  } catch (heartbeatError) {
    logger.error({ err: heartbeatError, role: "background-worker", task }, "Could not persist worker heartbeat");
  }
}
let syncPromise: Promise<void> | null = null;
let outboxPromise: Promise<void> | null = null;

function runSync(): Promise<void> {
  if (stopping) return Promise.resolve();
  if (syncPromise) return syncPromise;
  syncPromise = refreshSelectedLiveEvents()
    .then(async () => {
      await recordHeartbeat("sportscore-sync", "healthy");
      logger.info({ role: "background-worker", task: "sportscore-sync", completedAt: new Date().toISOString() }, "Worker sync tick completed");
    })
    .catch(async err => {
      await recordHeartbeat("sportscore-sync", "degraded", err);
      logger.error({ err, role: "background-worker", task: "sportscore-sync" }, "Worker SportScore sync failed");
    })
    .finally(() => { syncPromise = null; });
  return syncPromise;
}

function runOutbox(): Promise<void> {
  if (stopping) return Promise.resolve();
  if (outboxPromise) return outboxPromise;
  outboxPromise = processNotificationOutbox()
    .then(async delivered => {
      await recordHeartbeat("notification-outbox", "healthy");
      logger.info({ role: "background-worker", task: "notification-outbox", delivered, completedAt: new Date().toISOString() }, "Worker outbox tick completed");
    })
    .catch(async err => {
      await recordHeartbeat("notification-outbox", "degraded", err);
      logger.error({ err, role: "background-worker", task: "notification-outbox" }, "Worker notification outbox failed");
    })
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
        await recordHeartbeat("lifecycle", "stopped");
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

  await recordHeartbeat("lifecycle", "starting");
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
