import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("settlement audit supports an explicit system actor and remains idempotent", { skip: !process.env.DATABASE_URL }, async () => {
  const { db } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { recordBetSettlementAudit } = await import("./bet-settlement-audit");
  const idempotencyKey = "test:system-settlement:" + randomUUID();
  const rollback = new Error("rollback integration fixture");
  try {
    await db.transaction(async tx => {
      await recordBetSettlementAudit(tx, {
        idempotencyKey,
        action: "provider_result_review",
        entityType: "event",
        entityId: 1,
        performedBy: null,
        outcome: "review_required",
        metadata: { actorType: "system", provider: "SportScore" },
      });
      await recordBetSettlementAudit(tx, {
        idempotencyKey,
        action: "provider_result_review",
        entityType: "event",
        entityId: 1,
        performedBy: null,
        outcome: "review_required",
        metadata: { actorType: "system", provider: "SportScore" },
      });
      const rows = await tx.execute(sql`SELECT performed_by, metadata FROM bet_settlement_audit WHERE idempotency_key = ${idempotencyKey}`);
      assert.equal(rows.rows.length, 1);
      assert.equal((rows.rows[0] as { performed_by: number | null }).performed_by, null);
      assert.equal(((rows.rows[0] as { metadata: { actorType: string } }).metadata).actorType, "system");
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});
