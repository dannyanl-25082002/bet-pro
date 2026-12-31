import { eq, sql } from "drizzle-orm";
import { db, notificationsTable, usersTable } from "@workspace/db";
import { logger } from "./logger";
import { buildNotificationEmail, sendEmail } from "./mailer";

export type NotificationPayload = {
  userId: number;
  type: "deposit" | "withdrawal" | "bet" | "system";
  title: string;
  message: string;
};

type ClaimedNotification = {
  id: number;
  user_id: number;
  type: NotificationPayload["type"];
  title: string;
  message: string;
  attempts: number;
};

/** Enqueues a notification in the caller's transaction; it becomes deliverable only after that transaction commits. */
export async function enqueueNotification(
  executor: any,
  params: NotificationPayload,
  dedupeKey: string,
): Promise<void> {
  await executor.execute(sql`INSERT INTO notification_outbox
    (dedupe_key, user_id, type, title, message)
    VALUES (${dedupeKey}, ${params.userId}, ${params.type}, ${params.title}, ${params.message})
    ON CONFLICT (dedupe_key) DO NOTHING`);
}

/**
 * Delivers pending notifications with row-level leases. The inbox insert and
 * outbox acknowledgement share one transaction, so a crash cannot create a
 * duplicate inbox item or acknowledge an item that was not inserted.
 */
export async function processNotificationOutbox(batchSize = 50): Promise<number> {
  const safeBatchSize = Number.isInteger(batchSize) ? Math.min(100, Math.max(1, batchSize)) : 50;
  const claimed = await db.transaction(async tx => {
    const result = await tx.execute(sql`WITH picked AS (
      SELECT id
      FROM notification_outbox
      WHERE delivered_at IS NULL AND failed_at IS NULL
        AND available_at <= NOW()
        AND (locked_until IS NULL OR locked_until < NOW())
      ORDER BY created_at, id
      LIMIT ${safeBatchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE notification_outbox AS outbox
    SET locked_until = NOW() + INTERVAL '2 minutes',
        attempts = outbox.attempts + 1
    FROM picked
    WHERE outbox.id = picked.id
    RETURNING outbox.id, outbox.user_id, outbox.type, outbox.title, outbox.message, outbox.attempts`);
    return result.rows as ClaimedNotification[];
  });

  let delivered = 0;
  for (const item of claimed) {
    try {
      await db.transaction(async tx => {
        const current = await tx.execute(sql`SELECT id, delivered_at, failed_at
          FROM notification_outbox WHERE id = ${item.id} FOR UPDATE`);
        if (current.rows.length === 0
          || (current.rows[0] as { delivered_at: Date | null; failed_at: Date | null }).delivered_at
          || (current.rows[0] as { delivered_at: Date | null; failed_at: Date | null }).failed_at) return;

        await tx.insert(notificationsTable).values({
          userId: item.user_id,
          type: item.type,
          title: item.title,
          message: item.message,
        });
        await tx.execute(sql`UPDATE notification_outbox
          SET delivered_at = NOW(), locked_until = NULL, last_error = NULL
          WHERE id = ${item.id}`);
        delivered++;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      try {
        await db.execute(sql`UPDATE notification_outbox
          SET locked_until = NULL,
              available_at = CASE
                WHEN attempts >= 12 THEN available_at
                ELSE NOW() + make_interval(secs => LEAST(3600, (5 * power(2, LEAST(attempts, 9)))::int))
              END,
              failed_at = CASE WHEN attempts >= 12 THEN NOW() ELSE NULL END,
              last_error = ${message.slice(0, 1000)}
          WHERE id = ${item.id} AND delivered_at IS NULL AND failed_at IS NULL`);
      } catch (retryError) {
        logger.error({ err: retryError, outboxId: item.id }, "No se pudo programar el reintento de una notificación");
      }
      logger.error({ err, outboxId: item.id, attempts: item.attempts }, "Falló la entrega de una notificación; se reintentará");
    }
  }
  return delivered;
}

/**
 * Crea una notificación interna. Los avisos con email=true también se envían
 * por correo; los fallos de email no afectan la notificación interna.
 */
export async function createNotification(params: NotificationPayload & { email?: boolean }) {
  const { email, ...values } = params;
  try {
    await db.insert(notificationsTable).values(values);
  } catch (err) {
    logger.error({ err, userId: params.userId, type: params.type }, "No se pudo crear la notificación");
  }
  if (!email) return;
  try {
    const [user] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, params.userId)).limit(1);
    if (user) void sendEmail(buildNotificationEmail(user.email, params.title, params.message));
  } catch (err) {
    logger.error({ err, userId: params.userId }, "No se pudo enviar el aviso por correo");
  }
}
