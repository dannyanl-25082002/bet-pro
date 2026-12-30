import { sql } from "drizzle-orm";

/** Append-only, idempotent evidence for operator and automated settlement decisions. */
export type SettlementAuditAction =
  | "event_settled"
  | "event_cancelled"
  | "selection_resolved"
  | "bet_manually_settled"
  | "provider_result_review";

export async function recordBetSettlementAudit(
  tx: any,
  input: {
    idempotencyKey: string;
    action: SettlementAuditAction;
    entityType: "event" | "selection" | "bet";
    entityId: number;
    eventId?: number;
    betId?: number;
    selectionId?: number;
    userId?: number;
    performedBy?: number | null;
    outcome?: string;
    homeScore?: number;
    awayScore?: number;
    notes?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.execute(sql`INSERT INTO bet_settlement_audit
    (idempotency_key, action, entity_type, entity_id, event_id, bet_id, selection_id,
     user_id, performed_by, outcome, home_score, away_score, notes, metadata)
    VALUES (${input.idempotencyKey}, ${input.action}, ${input.entityType}, ${input.entityId},
      ${input.eventId ?? null}, ${input.betId ?? null}, ${input.selectionId ?? null},
      ${input.userId ?? null}, ${input.performedBy ?? null}, ${input.outcome ?? null},
      ${input.homeScore ?? null}, ${input.awayScore ?? null},
      ${(input.notes ?? "").slice(0, 2000)}, ${JSON.stringify(input.metadata ?? {})}::jsonb)
    ON CONFLICT (idempotency_key) DO NOTHING`);
}
