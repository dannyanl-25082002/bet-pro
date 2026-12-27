import { sql } from "drizzle-orm";

/**
 * Idempotent append-only audit record for every monetary state transition.
 * Must be called inside the same database transaction as the balance update.
 */
export type FinancialOperationType =
  | "deposit_credit" | "withdrawal_reserve" | "withdrawal_complete" | "withdrawal_release"
  | "bet_reserve" | "bet_loss" | "bet_payout" | "bet_refund" | "bet_cashout" | "admin_adjustment";

export async function recordFinancialOperation(
  tx: any,
  input: {
    idempotencyKey: string;
    operationType: FinancialOperationType;
    userId: number;
    referenceType: string;
    referenceId: number;
    amount: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const result = await tx.execute(sql`INSERT INTO financial_operations
    (idempotency_key, operation_type, user_id, reference_type, reference_id, amount, metadata)
    VALUES (${input.idempotencyKey}, ${input.operationType}, ${input.userId},
      ${input.referenceType}, ${input.referenceId}, ${input.amount},
      ${JSON.stringify(input.metadata ?? {})}::jsonb)
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id`);
  if (result.rows.length === 0) {
    throw new Error("FINANCIAL_OPERATION_ALREADY_RECORDED");
  }
}
