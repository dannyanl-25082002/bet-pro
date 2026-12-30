import { db, depositsTable, withdrawalsTable, usersTable, userPaymentBalancesTable, betFundingAllocationsTable, betsTable, betSelectionsTable, transactionsTable } from "@workspace/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { recordFinancialOperation } from "./financial-operations";
import { recordBetSettlementAudit } from "./bet-settlement-audit";
import { writeAudit } from "./audit";

export type PaymentMethod = "transfermovil" | "enzona" | "saldo_movil" | "crypto";

// Métodos permitidos para nuevas operaciones. El enum conserva crypto solo para historial legado.
export const PAYMENT_METHODS: PaymentMethod[] = ["transfermovil", "enzona", "saldo_movil"];

type FundingAllocation = { method: PaymentMethod; amount: number };

// La reconstrucción de saldos antiguos solo hace falta una vez por usuario: después, los depósitos y las apuestas
// ya crean sus propias filas. Sin esta marca se repetía en cada lectura de la cartera y en cada liquidación.
const seededUsers = new Set<number>();

async function seedExistingBalances(userId: number, executor?: any): Promise<Array<typeof userPaymentBalancesTable.$inferSelect>> {
  const query = executor ?? db;
  if (!executor && seededUsers.has(userId)) {
    return query.select().from(userPaymentBalancesTable).where(eq(userPaymentBalancesTable.userId, userId));
  }
  const current: Array<typeof userPaymentBalancesTable.$inferSelect> = await query.select().from(userPaymentBalancesTable).where(eq(userPaymentBalancesTable.userId, userId));
  const [user] = await query.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user) return current;

  const approvedDeposits = await query.select().from(depositsTable).where(and(eq(depositsTable.userId, userId), eq(depositsTable.status, "approved")));
  const completedWithdrawals = await query.select().from(withdrawalsTable).where(and(eq(withdrawalsTable.userId, userId), eq(withdrawalsTable.status, "completed")));
  const netByMethod = new Map<PaymentMethod, number>();
  for (const method of PAYMENT_METHODS) netByMethod.set(method, 0);
  for (const deposit of approvedDeposits) netByMethod.set(deposit.method, (netByMethod.get(deposit.method) || 0) + Number(deposit.amount));
  for (const withdrawal of completedWithdrawals) netByMethod.set(withdrawal.method, (netByMethod.get(withdrawal.method) || 0) - Number(withdrawal.amount));

  const positiveNet = [...netByMethod.entries()].reduce<Array<[PaymentMethod, number]>>(
    (result, [method, amount]) => {
      if (amount > 0) result.push([method, amount]);
      return result;
    },
    [],
  );
  const totalNet = positiveNet.reduce((sum, [, amount]) => sum + amount, 0);
  if (current.length === 0 && Number(user.balance) > 0 && totalNet > 0) {
    let distributed = 0;
    for (let index = 0; index < positiveNet.length; index++) {
      const [method, amount] = positiveNet[index];
      const proportionalAmount = index === positiveNet.length - 1
        ? Number((Number(user.balance) - distributed).toFixed(2))
        : Math.floor((Number(user.balance) * amount / totalNet) * 100) / 100;
      distributed += proportionalAmount;
      await query.insert(userPaymentBalancesTable).values({
        userId,
        method,
        availableBalance: String(proportionalAmount),
      }).onConflictDoNothing();
    }
  }

  const balances: Array<typeof userPaymentBalancesTable.$inferSelect> = await query.select().from(userPaymentBalancesTable).where(eq(userPaymentBalancesTable.userId, userId));
  const weights: Array<[PaymentMethod, number]> =
    totalNet > 0
      ? positiveNet
      : balances.reduce<Array<[PaymentMethod, number]>>(
          (result, balance) => {
            const amount = Number(balance.availableBalance) + Number(balance.retainedBalance);
            if (amount > 0) result.push([balance.method as PaymentMethod, amount]);
            return result;
          },
          [],
        );
  const weightTotal = weights.reduce((sum, [, amount]) => sum + amount, 0);
  if (weightTotal > 0) {
    const pendingBets = await query.select().from(betsTable)
      .where(and(eq(betsTable.userId, userId), eq(betsTable.status, "pending")));
    for (const bet of pendingBets) {
      const allocatePendingBet = async (tx: any) => {
        const locked = await tx.execute(sql`SELECT id FROM bets
          WHERE id = ${bet.id} AND user_id = ${userId} AND status = 'pending'
          FOR UPDATE`);
        if (locked.rows.length === 0) return;
        const existing = await tx.select().from(betFundingAllocationsTable)
          .where(and(eq(betFundingAllocationsTable.betId, bet.id), eq(betFundingAllocationsTable.userId, userId)));
        if (existing.length > 0) return;

        let allocated = 0;
        const allocations: FundingAllocation[] = [];
        for (let index = 0; index < weights.length; index++) {
          const [method, weight] = weights[index];
          const amount = index === weights.length - 1
            ? Number((Number(bet.amount) - allocated).toFixed(2))
            : Math.floor((Number(bet.amount) * weight / weightTotal) * 100) / 100;
          allocated += amount;
          if (amount > 0) allocations.push({ method, amount });
        }
        if (allocations.length === 0) return;
        for (const allocation of allocations) {
          await tx.insert(userPaymentBalancesTable).values({ userId, method: allocation.method }).onConflictDoNothing();
          await tx.insert(betFundingAllocationsTable).values({
            betId: bet.id,
            userId,
            method: allocation.method,
            amount: allocation.amount.toFixed(2),
          });
          await tx.execute(sql`UPDATE user_payment_balances
            SET retained_balance = retained_balance + ${allocation.amount.toFixed(2)}, updated_at = NOW()
            WHERE user_id = ${userId} AND method = ${allocation.method}`);
        }
      };
      if (executor) await allocatePendingBet(executor);
      else await db.transaction(allocatePendingBet);
    }
  }
  // Solo cachear después de una reconstrucción autónoma confirmada; una transacción externa aún puede revertirse.
  if (!executor) {
    if (seededUsers.size > 50_000) seededUsers.clear();
    seededUsers.add(userId);
  }
  return query.select().from(userPaymentBalancesTable).where(eq(userPaymentBalancesTable.userId, userId));
}

export async function getPaymentBalances(userId: number, executor?: any): Promise<Array<typeof userPaymentBalancesTable.$inferSelect>> {
  return seedExistingBalances(userId, executor);
}

export async function settleBetFunding(
  betId: number,
  userId: number,
  stake: number,
  status: "won" | "lost" | "cancelled",
  payout = 0,
  notes?: string,
  options?: { resolvePendingSelections?: boolean; performedBy?: number; source?: string; auditAction?: string; auditDetails?: string },
  executor?: any,
): Promise<"funded" | "legacy" | "already"> {
  if (!executor) await seedExistingBalances(userId);
  const settle = async (tx: any) => {
    const set: Partial<typeof betsTable.$inferInsert> = {
      status,
      settledAt: new Date(),
      ...(status === "won" ? { actualWin: payout.toFixed(2) } : {}),
      ...(notes !== undefined ? { adminNotes: notes } : {}),
    };
    const [claimedBet] = await tx.update(betsTable).set(set)
      .where(and(eq(betsTable.id, betId), eq(betsTable.userId, userId), eq(betsTable.status, "pending")))
      .returning({ id: betsTable.id });
    if (!claimedBet) return "already";

    if (options?.resolvePendingSelections) {
      await tx.update(betSelectionsTable).set({ status })
        .where(and(eq(betSelectionsTable.betId, betId), eq(betSelectionsTable.status, "pending")));
    }
    if (options?.performedBy) {
      await recordBetSettlementAudit(tx, {
        idempotencyKey: `bet-manual-settle:${betId}`,
        action: "bet_manually_settled", entityType: "bet", entityId: betId,
        betId, userId, performedBy: options.performedBy, outcome: status,
        notes: notes ?? "", metadata: { source: options.source ?? "admin" },
      });
      if (options.auditAction) {
        await writeAudit(tx, {
          action: options.auditAction, entityType: "bet", entityId: betId,
          performedBy: options.performedBy, details: options.auditDetails ?? notes ?? "",
        });
      }
    }

    const allocations = await tx.select().from(betFundingAllocationsTable)
      .where(and(eq(betFundingAllocationsTable.betId, betId), eq(betFundingAllocationsTable.userId, userId)))
      .orderBy(asc(betFundingAllocationsTable.id));

    if (status === "lost") {
      await recordFinancialOperation(tx, { idempotencyKey: `bet-loss:${betId}`, operationType: "bet_loss", userId, referenceType: "bet", referenceId: betId, amount: stake.toFixed(2) });
      for (const allocation of allocations) {
        await tx.execute(sql`UPDATE user_payment_balances
          SET retained_balance = GREATEST(retained_balance - ${allocation.amount}, 0), updated_at = NOW()
          WHERE user_id = ${userId} AND method = ${allocation.method}`);
      }
      await tx.execute(sql`UPDATE users SET retained_balance = GREATEST(retained_balance - ${stake.toFixed(2)}, 0) WHERE id = ${userId}`);
    } else if (status === "cancelled") {
      await recordFinancialOperation(tx, { idempotencyKey: `bet-refund:${betId}`, operationType: "bet_refund", userId, referenceType: "bet", referenceId: betId, amount: stake.toFixed(2) });
      for (const allocation of allocations) {
        await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance + ${allocation.amount},
              retained_balance = GREATEST(retained_balance - ${allocation.amount}, 0), updated_at = NOW()
          WHERE user_id = ${userId} AND method = ${allocation.method}`);
      }
      await tx.execute(sql`UPDATE users
        SET retained_balance = GREATEST(retained_balance - ${stake.toFixed(2)}, 0), balance = balance + ${stake.toFixed(2)}
        WHERE id = ${userId}`);
      await tx.insert(transactionsTable).values({ userId, type: "refund", amount: stake.toFixed(2), description: `Reembolso apuesta #${betId}` });
    } else {
      await recordFinancialOperation(tx, { idempotencyKey: `bet-payout:${betId}`, operationType: "bet_payout", userId, referenceType: "bet", referenceId: betId, amount: payout.toFixed(2) });
      let distributed = 0;
      for (let index = 0; index < allocations.length; index++) {
        const allocation = allocations[index];
        const allocatedPayout = index === allocations.length - 1
          ? Number((payout - distributed).toFixed(2))
          : Number((payout * Number(allocation.amount) / stake).toFixed(2));
        distributed += allocatedPayout;
        await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance + ${allocatedPayout.toFixed(2)},
              retained_balance = GREATEST(retained_balance - ${allocation.amount}, 0), updated_at = NOW()
          WHERE user_id = ${userId} AND method = ${allocation.method}`);
      }
      await tx.execute(sql`UPDATE users
        SET retained_balance = GREATEST(retained_balance - ${stake.toFixed(2)}, 0), balance = balance + ${payout.toFixed(2)}
        WHERE id = ${userId}`);
      await tx.insert(transactionsTable).values({ userId, type: "win", amount: payout.toFixed(2), description: `Ganancia apuesta #${betId}` });
    }
    return allocations.length > 0 ? "funded" : "legacy";
  };
  return executor ? settle(executor) : db.transaction(settle);
}
/** Totales del historial de movimientos de un usuario, calculados en la base de datos. */
export async function getTransactionTotals(userId: number) {
  const totals = await db.select({ type: transactionsTable.type, total: sql<string>`COALESCE(SUM(${transactionsTable.amount}), 0)` })
    .from(transactionsTable).where(eq(transactionsTable.userId, userId)).groupBy(transactionsTable.type);
  const totalOf = (type: string) => Math.round(Number(totals.find(row => row.type === type)?.total ?? 0) * 100) / 100;
  return { totalDeposited: totalOf("deposit"), totalWithdrawn: totalOf("withdrawal"), totalWon: totalOf("win"), totalLost: totalOf("bet") };
}
