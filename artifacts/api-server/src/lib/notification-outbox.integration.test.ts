import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("notification outbox delivers committed notifications exactly once", { skip: !process.env.DATABASE_URL }, async t => {
  const { db, usersTable } = await import("@workspace/db");
  const { eq, sql } = await import("drizzle-orm");
  const { enqueueNotification, processNotificationOutbox } = await import("./notifications");
  const [user] = await db.select({ id: usersTable.id }).from(usersTable).limit(1);
  if (!user) {
    t.skip("No hay usuario de prueba disponible");
    return;
  }

  const suffix = randomUUID();
  const dedupeKey = `test:notification-outbox:${suffix}`;
  const title = `Outbox integration ${suffix}`;
  const payload = {
    userId: user.id,
    type: "bet" as const,
    title,
    message: "Verificación de entrega durable",
  };

  await db.transaction(async tx => {
    await enqueueNotification(tx, payload, dedupeKey);
    await enqueueNotification(tx, payload, dedupeKey);
  });

  try {
    await processNotificationOutbox(100);
    const delivered = await db.execute(sql`SELECT delivered_at, attempts
      FROM notification_outbox WHERE dedupe_key = ${dedupeKey}`);
    assert.equal(delivered.rows.length, 1);
    assert.ok((delivered.rows[0] as { delivered_at: Date | null }).delivered_at);

    const inbox = await db.select().from((await import("@workspace/db")).notificationsTable)
      .where(eq((await import("@workspace/db")).notificationsTable.title, title));
    assert.equal(inbox.length, 1);

    // A second drain must not create another inbox row for an acknowledged item.
    await processNotificationOutbox(100);
    const afterRetry = await db.select().from((await import("@workspace/db")).notificationsTable)
      .where(eq((await import("@workspace/db")).notificationsTable.title, title));
    assert.equal(afterRetry.length, 1);
  } finally {
    await db.execute(sql`DELETE FROM notifications WHERE title = ${title}`);
    await db.execute(sql`DELETE FROM notification_outbox WHERE dedupe_key = ${dedupeKey}`);
  }
});
