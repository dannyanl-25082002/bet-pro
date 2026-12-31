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

let syncRunning = false;
let outboxRunning = false;
let stopping = false;

async function runSync(): Promise<void> {
  if (syncRunning || stopping) return;
  syncRunning = true;
  try {
    await refreshSelectedLiveEvents();
  } catch (err) {
    logger.error({ err }, "Worker SportScore sync failed");
  } finally {
    syncRunning = false;
  }
}

async function runOutbox(): Promise<void> {
  if (outboxRunning || stopping) return;
  outboxRunning = true;
  try {
    const delivered = await processNotificationOutbox();
    if (delivered > 0) logger.info({ delivered }, "Notification outbox batch delivered");
  } catch (err) {
    logger.error({ err }, "Worker notification outbox failed");
  } finally {
    outboxRunning = false;
  }
}

async function main(): Promise<void> {
  logger.info({
    role: "background-worker",
    syncIntervalMs,
    outboxIntervalMs,
    nodeEnv: process.env.NODE_ENV ?? "development",
  }, "BetPro background worker starting");

  // Run immediately after startup; interval callbacks are guarded against overlap.
  await Promise.all([runSync(), runOutbox()]);
  const syncTimer = setInterval(() => void runSync(), syncIntervalMs);
  const outboxTimer = setInterval(() => void runOutbox(), outboxIntervalMs);
  // Keep both timers referenced: unlike the API, this process has no HTTP
  // server handle to keep Node alive while it waits for the next job tick.

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    clearInterval(syncTimer);
    clearInterval(outboxTimer);
    logger.info({ signal }, "Background worker shutdown started");
    // Let already claimed batches finish before closing PostgreSQL connections.
    while (syncRunning || outboxRunning) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    try {
      await pool.end();
      logger.info({ signal }, "Background worker shutdown completed");
    } catch (err) {
      logger.error({ err, signal }, "Background worker database shutdown failed");
      process.exitCode = 1;
    }
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

process.on("unhandledRejection", reason => {
  logger.error({ err: reason }, "Background worker unhandled rejection");
});

main().catch(async err => {
  logger.error({ err }, "Background worker failed to start");
  try { await pool.end(); } catch (closeError) {
    logger.error({ err: closeError }, "Background worker database pool close failed");
  }
  process.exit(1);
});
